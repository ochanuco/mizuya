# pstack model configuration. One line per role. Delete a line to fall back to the skill default.

# `inherit-parent` or `auto` as a value: the role runs on the parent chat model (omit Task `model` and spawn `generalPurpose`). Alias entries in a panel list still count toward its fan-out.

# Judgment stays on the parent (the seat's own model); delegated code and review panels run on Sonnet/Opus to keep the main context's cost down. No non-Claude model is available, so Arena has no cross-vendor judge.

# defaults: 3

# budget: medium (high)

feature, refactoring: sonnet high
bug-fix: sonnet high
perf-issue: sonnet high
hillclimb: sonnet high
judgment and prose: inherit-parent
arena runners: sonnet high, opus high
arena cross-judge pool: sonnet high
swarm workers: sonnet high
interrogate reviewers: sonnet high, opus high
