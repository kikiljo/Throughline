# Throughline · 一线相续

Throughline is a local, persistent memory engine for conversational agents. Text fades in segments over time instead of requiring the entire conversation log to be replayed. Segment survival is deterministic for a fixed history and clock. A busy memory can decay faster; no model calls are needed for decay.

This release is the **standalone state engine**, not an installable OpenClaw plugin. Call it from your own ingestion and retrieval code. Prompt assembly, scheduling, and cross-channel authorization are outside its scope.

## Try it

Use Node.js 22+ and run `node --test`. The test creates only synthetic data in a temporary directory.

## Integration

Use a dedicated local directory. Put a `control.json` there such as:

```json
{"private_sessions":["demo:local"],"forget_scale":1.25}
```

The source allowlist is empty by default. Use exact session identifiers and let only trusted code supply them. Call `seedState(dir, entries)` once to initialize, then `advanceState(dir, entries)` to ingest and apply elapsed decay, or `previewState(dir)` for a read-only preview. Entries contain `id`, ISO timestamp `ts`, `session`, `role` (user or assistant), and `text`.

Use a single writer per state directory. State files can contain private text and are not encrypted; never commit them. The checksum detects corruption, not tampering. Faded text can lose negation or attribution; do not use fragments as authoritative evidence. Decay is not secure erasure.
