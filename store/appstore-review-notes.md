# Notas para App Review — Dotrino Remote Desktop (iOS)

Texto del campo **Notes** de «App Review Information» en App Store Connect. Todavía no hay vídeo:
el repo no tiene `ReviewRecordingUITests`. La app necesita una computadora con el agente de
escritorio remoto y una bóveda; no hay demo en el repo, así que se ofrece a pedido.

```
1. PURPOSE AND AUDIENCE
Dotrino Remote Desktop shows and controls the desktop of the user's own computer from the iPhone.
The computer runs the free Dotrino remote desktop agent (Linux). It is for people who want to reach
their own computer from the phone. Only devices of the user's own account can connect, and
everything is end-to-end encrypted. Part of Dotrino, open-source (MIT) apps built around the privacy
of the user's data.

2. HOW TO ACCESS THE MAIN FEATURES
- First launch: "Create profile" makes a Dotrino profile on the phone (a key pair; no email, no
  password). "Adopt a profile" uses one the user already has.
- "Link to my vault" links the phone to the user's own Dotrino vault.
- "Your desktops" lists the user's computers running the agent ("Look again" refreshes). "How to set
  it up" opens our help page (wiki.dotrino.com) in Safari.
- Tap a computer: its windows appear. "Open windows" switches window. "How touch behaves": "Pan" or
  "Mouse". "Keyboard" types. "Disconnect" leaves. A computer may ask for its "Machine code".
- Reviewing needs a computer running the agent, linked to a test account. A demo is available on
  request.
- The button with two speech bubbles in the top bar opens "Share and feedback": our Discord, report
  a bug, share the app.

3. EXTERNAL SERVICES
- proxy.dotrino.com, our own open-source relay, when the phone and the computer are not connected
  directly. End-to-end encrypted: the relay cannot read it. When possible the connection goes
  directly between the devices (WebRTC).
- A relay the user set up in their own vault, if any.
- profile.dotrino.com, vault.dotrino.com and id.dotrino.com: our own profile pages.
- The user's own computer, running the agent.
No third-party analytics, advertising, payment or AI services. No tracking.

4. PAYMENTS
None. No in-app purchases, no subscriptions, no donations, and no links to any. The app only opens
our own profile pages inside it, and they show no payment options inside the app.

5. PERMISSIONS
- Camera: to scan the pairing QR code of the user's vault.

6. REGIONAL DIFFERENCES
None. Same in every region, in Spanish and English.

7. REGULATED INDUSTRY / THIRD-PARTY MATERIAL
Not applicable. The app shows only the user's own computer. All code is our own (MIT).
```
