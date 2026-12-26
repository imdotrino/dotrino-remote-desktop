# @dotrino/remote-desktop-agent

> **Parte del ecosistema [Dotrino](https://dotrino.com).**

El agente de [Dotrino Remote Desktop](https://remote-desktop.dotrino.com/): deja usar el escritorio
de esta máquina (Linux, X11 o Wayland) desde el navegador de otro aparato de tu cuenta. No manda
píxeles: manda el **árbol de accesibilidad** del escritorio (AT-SPI) y luego solo lo que cambia.
Solo entran los aparatos que tu acta reconoce, y todo va cifrado de punta a punta.

**Cómo se usa:** [wiki.dotrino.com/herramientas/escritorio-remoto](https://wiki.dotrino.com/herramientas/escritorio-remoto/).

Los paquetes `@dotrino/*` no están en npmjs: salen del registro de Dotrino. Díselo a npm una vez por máquina:

```bash
npm config set @dotrino:registry https://dotrino-deps.s3.amazonaws.com/npm/
```

```sh
npm install -g @dotrino/remote-desktop-agent
dotrino-remote-desktop-agent          # enlaza con tu bóveda la primera vez y corre
dotrino-remote-desktop-agent info     # qué aparato es (su ID)
dotrino-remote-desktop-agent update   # cómo se actualiza (§15)
dotrino-remote-desktop-agent service install   # arranca solo al iniciar tu sesión
```

`service install` lo pone en el inicio automático del escritorio (`~/.config/autostart`), con un
supervisor que lo vuelve a levantar si se cae. No es una unidad de systemd: el agente necesita la
sesión gráfica, y lo que arranca al encender no la tiene. `service status` y `service uninstall`.

Las ventanas de esta máquina (la app de escritorio) le hablan por un socket local
(`remote-desktop.sock` en la carpeta del enlace, solo del usuario), y el agente entra por ellas en
tus otras máquinas con su propio enlace (≥ 0.7.0).

Corre dentro de la sesión gráfica del usuario: necesita su bus de sesión y el de accesibilidad
(`at-spi2-core`). En X11 le pide al gestor de ventanas cerrar, minimizar, maximizar, restaurar, mover y
traer al frente; cerrar es siempre el cierre normal, que deja a la app preguntar por lo no guardado. Usa
`xprop` y `xdotool` (los iconos de la barra de tareas) y `ffmpeg` (el vídeo de lo que no publica accesibilidad). Protocolo y diseño: [el repo](https://github.com/imdotrino/dotrino-remote-desktop).

MIT.
