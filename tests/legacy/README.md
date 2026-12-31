# 历史情绪 / 分期审计脚本（已退役）

`emotion-all.mjs`、`phase-audit.mjs` 是 2026-11 那套 158 句 / 12 桶 / 三态字数差阶段的历史脚本，依赖已不存在的 `lib/voicestyle.js`；当前基准不再覆盖它们。

替代入口：

- `node tests/mood-judge.mjs` —— 53 词映射、tender/irritated 存活、衰减、自动消息
- `node tests/emotion-judge-bench.mjs` —— 300 真人金标 + 300 题库
- `node tests/empathy-gate.mjs` —— 共情闸
- `node tests/conservation-emo.mjs` —— 情绪守恒
- `node tests/usage-labels.mjs` / `answer-evidence-policy.mjs` —— 证据/答法标签

`npm run audit:emotion` 已改为跑上述现行套件；不要再用旧脚本的“全过”当依据。
