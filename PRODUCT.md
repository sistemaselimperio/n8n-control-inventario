# Product

<!-- impeccable:product-schema 1 -->

## Platform

android

## Users
Warehouse workers (bodegueros) of Comercializadora El Imperio, grouped by section: today "Bodega Chiquinquirá" and "Bodega Polo Sur". Each section shares one Android phone. They sign in with the section's PIN, photograph a delivery guide or invoice, and confirm quantities. They work standing, in a hurry, sometimes with gloves or poor light. Confirmed by the user on 2026-12-26.

## Product Purpose
Control Logístico Multi-Sede: stop duplicate deliveries across sites. The app captures the document photo, a vision model extracts the data, and the backend blocks a document that was already delivered. Success means a worker gets from unlocking the phone to the camera in seconds, without picking a person or a site.

## Operating Context
Shared phones in warehouses; the admin dashboard (`/creador`) manages sections, sites and PINs. A section belongs to one site (empleados.sede_id), so the PIN alone determines who and where.

## Capabilities and Constraints
- Login is PIN only (4 to 6 digits, unique among active sections). It uses the phone's numeric keyboard, not a custom keypad.
- React Native + Expo SDK 57 with OTA updates; there is no native change without a new APK.
- UI copy is in neutral or Colombian Spanish, never voseo.

## Brand Commitments
- Name: "El Imperio", tagline "Control de despachos".
- Palette from the logo, kept as is: `MARCA` in `apps/mobile/vidrio.tsx` (sky blue #1f56b8, blue #123a82, night #081633, gold #f5c542, official green #3d8e33, ink #0b1d45).
- Logo: `apps/mobile/assets/logo-empresa.jpg`.

## Product Principles
- Fewer steps beat more options: show only what is needed to sign in.
- Always confirm which section signed in, because the phone is shared.
- Use large targets and high contrast for gloves, hurry and poor light.
