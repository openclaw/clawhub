# Shared installer-only qualification binding. Sourced after script_dir is set.
# Native amd64/arm64 image publication and smoke: runtime run 53122436472.
# Verify the matching host and scanner-tools trees before installation.
qualified_source_commit=8c2b0e04775af02045cb4838894adcfdc198e336
qualified_source_tree=835af1044a7ca6d255f4d7a71334540e3dfa7790
qualified_runtime_tree=c0159311cc079d275f3ee78f231d44c043fa212c
qualified_runtime_image=ghcr.io/openclaw/clawscan-runtime@sha256:39b757fa2b6272e2522f1ac0a6c9ae8f43dcaf720df329c5fa011bb68a06e1f8

select_clawscan_source() {
  default_commit=$(cat "$script_dir/clawscan-source-commit.txt")
  selected_commit=$default_commit
  # An explicit argument may select only the default or this qualified candidate.
  # In particular, an empty explicit argument is not a request for the default.
  if [ "$#" -ne 0 ]; then selected_commit=$1; fi
  case "$selected_commit" in
    *[!a-f0-9]*|'') echo 'ClawScan requires a full reviewed source commit' >&2; exit 1 ;;
  esac
  [ "${#selected_commit}" -eq 40 ] || { echo 'ClawScan source commit must be 40 hex characters' >&2; exit 1; }
  [ "$selected_commit" = "$default_commit" ] || [ "$selected_commit" = "$qualified_source_commit" ] || {
    echo 'ClawScan install source is not an approved candidate' >&2; exit 1;
  }
}

verify_clawscan_source() {
  [ "$(git -C "$1" rev-parse HEAD)" = "$selected_commit" ] || {
    echo 'ClawScan source revision mismatch' >&2; exit 1;
  }
  if [ "$selected_commit" = "$qualified_source_commit" ]; then
    source_status=$(git -C "$1" status --porcelain=v1 --untracked-files=all --ignored) || {
      echo 'Cannot verify qualified ClawScan source cleanliness' >&2; exit 1;
    }
    [ "$(git -C "$1" rev-parse 'HEAD^{tree}')" = "$qualified_source_tree" ] &&
    [ "$(git -C "$1" rev-parse HEAD:docker/clawscan-runtime)" = "$qualified_runtime_tree" ] &&
    [ -z "$source_status" ] || {
      echo 'Qualified ClawScan source must match its clean source and runtime trees' >&2; exit 1;
    }
  fi
}
