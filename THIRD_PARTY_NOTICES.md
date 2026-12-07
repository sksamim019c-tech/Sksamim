# Third-Party Notices and Attributions

DARK MASK AI (Creator & Developer: SK Sefa Official & HACKINGCYBER) preserves its original brand, identity, and functionality while integrating and adapting compatible open-source features, engineering patterns, and UI concepts from the following reference project(s) with proper attribution.

---

## MARK LVIII (58) — JARVIS

- **Repository**: https://github.com/FatihMakes/Mark-LVIII
- **Copyright**: Copyright (c) 2026 FatihMakes
- **License**: Creative Commons Attribution-NonCommercial 4.0 International (CC BY-NC 4.0)
- **License URL**: https://creativecommons.org/licenses/by-nc/4.0/legalcode

### Adapted & Integrated Components in DARK MASK AI
1. **Autonomous Coding Safeguards & Static/Cross-File Checks** (`src/mobile/coding/codeChecks.ts`, `server.ts`):
   - Inspired by `actions/dev_agent.py` and `core/code_checks.py` by FatihMakes.
   - Protected secret-file path detection, dropped configuration key protection (`dropped_data`), truncated rewrite detection, dependency-ordered multi-file planning, cross-file consistency review, and multi-round verify/fix loops.
2. **Project Undo / Backup Snapshot Stack** (`src/mobile/coding/undoStack.ts`):
   - Inspired by `core/undo.py` and `.jarvis_backup` snapshot recovery by FatihMakes.
   - Reversible per-project workspace snapshots before AI edits, deletions, and autonomous fix passes.
3. **Citation-Verified Technical Research & Structured Code Review** (`server.ts`, `CodingStudio.tsx`):
   - Inspired by `core/tasks/research.py` and `core/tasks/engine.py` by FatihMakes.
   - Structured code review findings (`summary`, severity, location, actionable fix) and strict `[n]` citation validation (`[?]` replacement for ungrounded citations).
4. **Arc Core Telemetry Ring & Situational HUD Overlays** (`CyberScene3D.tsx`, `MyraaCoreVisualizer.tsx`):
   - Inspired by `gui/hud.py` and `gui/reactor.py` by FatihMakes.
   - Bearing graduation rings, audio-reactive speaking/listening telemetry arcs, radar sweeps, and selectable HUD backdrop modes (Grid / Hex / Stars).

> Note: Because Mark-LVIII is licensed under CC BY-NC 4.0, any code or design elements derived from Mark-LVIII must retain attribution to **FatihMakes** and are restricted to non-commercial use under the terms of CC BY-NC 4.0.
