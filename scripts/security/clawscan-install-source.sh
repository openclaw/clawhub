# Shared installer-only qualification binding. Sourced after script_dir is set.
# SkillSpector 2.13.7 and evidence-only judge retained; plugin audit reliability from openclaw/clawscan#247.
# Native amd64/arm64 image publication and smoke: runtime run 53088627131.
# Verify the matching host and scanner-tools trees before installation.
qualified_source_commit=2488a990530674aa5253aa71dab98c847020d45c
qualified_source_tree=650a3ea9ac6852b3a8affc3713fc5198c3e6cfac
qualified_runtime_tree=227cb44021829958a59c8c178ea554bae16453c4
qualified_runtime_image=ghcr.io/openclaw/clawscan-runtime@sha256:0aa6b23bc2957677608a39e0b0620d8d2ac00bde22c365c81dbc536b6ae0b179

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
