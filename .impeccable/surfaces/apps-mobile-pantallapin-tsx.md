---
version: 1
slug: "apps-mobile-pantallapin-tsx"
primary_target: "apps/mobile/PantallaPin.tsx"
related_targets: []
---

# Login PIN (apps/mobile/PantallaPin.tsx)

Mode: Operate. Scope: extension of the established app world (MARCA palette, night-blue grid background from PantallaEntrada, gold accent). No world change, no DESIGN.md change.
Job: a section signs in with its PIN alone; the site comes from empleado.sede_id. No site picker.

## Direction contract
- THESIS: The PIN is the whole screen. The usual login is a form card holding a field; this one refuses the card and makes the six digit slots themselves the hero, big enough for gloved thumbs.
- OWN-WORLD: Night-blue ground with the existing grid and light beams. Six tall rounded slots on a faint glass tint, outlined in white at 20%. The active slot glows gold. Filled slots carry a gold dot. Success turns them official green. Uses the gold gradient button, the Ionicons line set, and the display face for headings.
- STORY: The worker sees the brand, "Ingresa tu PIN" and the slots with the keyboard already open, then types. At 6 digits it enters on its own; at 4 or 5 they tap Ingresar. A welcome line confirms the section and site before Inicio opens.
- FIRST VIEWPORT: Compact brand header at top. Centered title (30) with the subtitle "Usa el PIN de tu sección." Below it a full-width row of 6 slots (about 52x64), then the message line, then the full-width gold button above the keyboard. The WhatsApp help sits at the bottom.
- FORM: Single-task unlock screen; signature interaction: slots pop as each digit lands, active slot pulses gold, and on success the slots cascade to green with "Hola, <sección>" + site for ~700 ms. seed: none (pinned) "un login bonito y agradable al usuario", palette MARCA pinned by brand.
- FINISH: "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
