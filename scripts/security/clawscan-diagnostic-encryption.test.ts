import { execFileSync } from "node:child_process";
/* @vitest-environment node */
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { runWorkerCommand } from "../lib/runWorkerCommand";
import {
  diagnosticEvidenceContainsCredential,
  encryptDiagnosticEvidence,
  requireDiagnosticRecipient,
} from "./clawscan-diagnostic-encryption";
import recipients from "./fixtures/diagnostic-age-recipients.json";

vi.mock("../lib/runWorkerCommand", () => ({ runWorkerCommand: vi.fn() }));
afterEach(() => vi.clearAllMocks());

it.each(Object.entries(recipients))(
  "admits one generated native %s recipient",
  (_kind, recipient) => {
    expect(requireDiagnosticRecipient(recipient)).toBe(recipient);
  },
);

it("rejects unsupported recipient types and malformed native shapes", () => {
  for (const value of [
    undefined,
    "",
    "ssh-ed25519 AAAA",
    "AGE-SECRET-KEY-PQ-1TEST",
    "age1plugin1test",
    "passphrase",
    recipients.hybrid.slice(0, -1),
    `${recipients.hybrid}q`,
    `${recipients.hybrid.slice(0, -1)}i`,
    recipients.hybrid.toUpperCase(),
    `${recipients.hybrid}\n`,
    `${recipients.classic},${recipients.hybrid}`,
    `--recipient ${recipients.hybrid}`,
  ])
    expect(() => requireDiagnosticRecipient(value)).toThrow(
      "native age X25519 or hybrid recipient",
    );
});

it.each(Object.entries(recipients))(
  "passes the native %s recipient unchanged to age and publishes only ciphertext and its receipt",
  async (_kind, recipient) => {
    const root = await mkdtemp(join(tmpdir(), "encrypt-diagnostic-success-"));
    const output = `${root}-output`;
    try {
      await mkdir(join(root, "evidence"));
      vi.mocked(runWorkerCommand).mockImplementation(async (command, args, options) => {
        expect(Object.keys(options.env).sort()).toEqual(["LANG", "PATH"]);
        if (command === "tar") await writeFile(join(root, "capture.tar.gz"), "private archive");
        else {
          expect(command).toBe("/pinned-age");
          expect(args).toEqual([
            "--encrypt",
            "--recipient",
            recipient,
            "--output",
            join(root, "capture.tar.gz.age.partial"),
            join(root, "capture.tar.gz"),
          ]);
          await writeFile(
            join(root, "capture.tar.gz.age.partial"),
            `age-encryption.org/v1\n${"x".repeat(100)}`,
          );
        }
        return { stdout: "", stderr: "" };
      });
      const receipt = await encryptDiagnosticEvidence({
        privateRoot: root,
        output,
        recipient,
        ageBinary: "/pinned-age",
        runId: "123",
        source: "b".repeat(40),
        manifestSha256: "c".repeat(64),
      });
      expect(receipt).toMatchObject({
        recipient,
        originalManifestSha256: "c".repeat(64),
        plaintextUploaded: false,
        publicationClaimed: false,
      });
      expect(JSON.parse(await readFile(join(output, "receipt.json"), "utf8"))).toEqual(receipt);
      expect((await readdir(output)).sort()).toEqual(["capture.tar.gz.age", "receipt.json"]);
      expect(await readdir(root)).toEqual(["evidence"]);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(output, { recursive: true, force: true });
    }
  },
);

it("preserves real subprocess evidence, findings and exit status while excluding a fake provider key", () => {
  expect(() =>
    execFileSync(
      "python3",
      ["-B", "scripts/security/diagnostic-capture/test_capture_contract.py"],
      { env: { PATH: process.env.PATH }, timeout: 15_000, stdio: "pipe" },
    ),
  ).not.toThrow();
});

it("rejects an injected key in plaintext reports or metadata, including an unresolved suffix", () => {
  const canary = "CANARY_PROVIDER_CREDENTIAL_FOR_LOCAL_TEST_ONLY";
  expect(diagnosticEvidenceContainsCredential(Buffer.from(`Bearer ${canary}\n`), [canary])).toBe(
    true,
  );
  expect(
    diagnosticEvidenceContainsCredential(Buffer.from(`failure: ${canary.slice(0, 17)}`), [canary]),
  ).toBe(true);
  expect(
    diagnosticEvidenceContainsCredential(
      Buffer.from('{"finding":"preserved","credential":"[REDACTED_INJECTED_CREDENTIAL]"}\n'),
      [canary],
    ),
  ).toBe(false);
});

it.each(Object.entries(recipients))(
  "never exposes an artifact destination when %s encryption fails, and never passes provider credentials",
  async (_kind, recipient) => {
    const root = await mkdtemp(join(tmpdir(), "encrypt-diagnostic-failure-"));
    const output = `${root}-output`;
    try {
      await mkdir(join(root, "evidence"));
      await writeFile(join(root, "evidence", "private-report.json"), "PRIVATE_CAPTURE");
      vi.mocked(runWorkerCommand).mockImplementation(async (_command, args, options) => {
        expect(Object.keys(options.env).sort()).toEqual(["LANG", "PATH"]);
        if (args.includes("--encrypt")) {
          await writeFile(args[args.indexOf("--output") + 1]!, "partial ciphertext");
          throw new Error("Encryption failed");
        }
        await writeFile(join(root, "capture.tar.gz"), "private archive");
        return { stdout: "", stderr: "" };
      });
      await expect(
        encryptDiagnosticEvidence({
          privateRoot: root,
          output,
          recipient,
          ageBinary: "/pinned-age",
          runId: "123",
          source: "b".repeat(40),
          manifestSha256: "c".repeat(64),
        }),
      ).rejects.toThrow("no artifact may be uploaded");
      expect(await readdir(root)).toEqual(["evidence"]);
      await expect(readFile(join(output, "capture.tar.gz.age"))).rejects.toThrow();
      expect(runWorkerCommand).toHaveBeenCalledTimes(2);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(output, { recursive: true, force: true });
    }
  },
);
