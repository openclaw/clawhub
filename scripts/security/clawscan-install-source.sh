# Shared installer-only qualification binding. Sourced after script_dir is set.
# Native amd64/arm64 image publication and smoke: runtime run 53144138968.
# Verify the matching host and scanner-tools trees before installation.
qualified_source_commit=8417c29eac96b7a57807841c9bc5265b54a1da30
qualified_source_tree=76f49b7e43488b5bca61a2acc6ceba2a7a0e4fe7
qualified_runtime_tree=565cf7c298f7f37ae65f438c3b4837b860882ca3
qualified_runtime_image=ghcr.io/openclaw/clawscan-runtime@sha256:5346833d99a57818c73e5f49c35976d00feb6cb3f9636268965ea4bbd39f738c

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
