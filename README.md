# Dotrino Remote Desktop

> **Parte del ecosistema [Dotrino](https://dotrino.com).**

El escritorio de tu computadora (Linux), desde otro aparato de tu cuenta: en el navegador, en la app
nativa de Android o iOS, o en la app de escritorio. Transmite el **árbol de accesibilidad** del
escritorio (ventanas, botones, menús, textos, con su posición; lo mismo que leen los lectores de
pantalla) y después solo lo que cambia. El navegador lo dibuja en SVG. Lo que no publica
accesibilidad llega como vídeo de ese rectángulo. Solo entran los aparatos que tu **acta** reconoce
con el permiso `desktop` (`dotrino-vault caps <ID> +desktop`), y todo viaja cifrado de punta a punta.
No hay puertos abiertos. La máquina puede pedir además su propia clave
(`dotrino-remote-desktop-agent lock`).

**Cómo se usa:** en el wiki, [escritorio remoto](https://wiki.dotrino.com/herramientas/escritorio-remoto/).

```
 navegador (aparato de la cuenta)              máquina (sesión gráfica)
 ┌───────────────────────────────┐            ┌────────────────────────────────┐
 │ remote-desktop.dotrino.com     │            │ @dotrino/remote-desktop-agent   │
 │ RemoteAgentClient + SVG        │            │ startRemoteAgent + AT-SPI       │
 └──────────────┬────────────────┘            └──────────────┬─────────────────┘
                └──── proxy.dotrino.com · sesión cifrada ─────┘
          las dos puntas se juzgan contra el ACTA de la cuenta
```

## Por qué así

| | Píxeles (VNC) | Vídeo | **Accesibilidad (esto)** |
|---|---|---|---|
| Una ventana entera | 150–300 KB | flujo continuo | **~4 KB** comprimidos |
| Un cambio | el rectángulo entero | cuadros | **bytes** (`este campo dice X`) |
| Texto | borroso al moverse | borroso en color | **exacto** |
| Lo que es imagen | sí | sí | **vídeo de ese rectángulo** (solo si cambia; reducido por el proxio) |

Medido el 2026-11-16 en un XFCE con dos monitores: la escena entera son 525 nodos (57 KB de JSON)
y los cambios, de 0,3 a 2 KB.

**Los huecos llevan vídeo** (agente ≥ 0.3.0): de la ventana que se mira, ella entera si no publica nada o
su hueco más grande. `ffmpeg` captura solo ese rectángulo (x11grab → H.264 baseline) y descarta los cuadros
iguales antes de codificar: una ventana quieta no manda nada. El navegador lo decodifica con WebCodecs.
**El vídeo según el camino:** por WebRTC directo, socket local o Bluetooth, a calidad completa (15 cuadros/s);
por el proxio o el TURN de tu perfil, muy conservador (un cuarto de los píxeles, 3 cuadros/s, ~150 kbps;
medido: ~16 KB/s contra ~53 KB/s del directo con la misma ventana en movimiento).

**El límite, dicho:** lo que no publica accesibilidad no se ve por dentro. Las apps GTK la publican
siempre. Chrome, VS Code, Slack y demás Electron solo si se abren con `--force-renderer-accessibility` y
con la accesibilidad del escritorio ya encendida (el agente la enciende solo mientras alguien mira; la
variable `ACCESSIBILITY_ENABLED=1` al abrirlas hace lo mismo para esa app). Sin eso van en vídeo. Un lienzo, una foto, un vídeo o un juego son un hueco:
sale su nombre y, al mirar esa ventana, su vídeo. Las ventanas de apps que no publican nada salen
también en la barra de tareas (agente ≥ 0.10.0). El vídeo (`ffmpeg`), los iconos (`xprop`, `xdotool`),
los botones de las ventanas y la lista de esas apps son solo de **X11**; en Wayland queda la accesibilidad.

**Una app que publica el sitio de sus elementos pero no su texto** (los iconos de Thunar, el lienzo de
GIMP) tampoco queda muda: esa zona se marca como hueco. Con varias zonas en una ventana, la página dice
cuántas hay y «Ver la siguiente» lleva el vídeo de una a otra; la ya vista se queda con su última imagen.
El vídeo es el rectángulo de la pantalla: si otra ventana lo tapa, sale la que tapa.

**El texto lleva su letra:** tamaño, familia genérica, negrita, color, fondo y sitio de cada renglón, si la
app los dice. De un texto largo va el trozo que se ve. El color de la app se usa solo si se sabe el fondo de
la ventana, y se corrige hasta que se lee (4,5:1); si no, lo pone el tema. Un texto lleva un solo color: el
de la sintaxis no va.

## Los botones de las ventanas

En X11, la franja de encima del escritorio lleva mover, minimizar, maximizar o restaurar, y cerrar, para la
ventana que se mira. Van siempre en el mismo sitio y miden lo mismo con cualquier zoom. Lo que una ventana no
permite sale apagado. Si la app dibuja sus propios botones, no se repiten. Las minimizadas siguen en la barra
de tareas, y tocarlas las recupera.

El agente se las pide al gestor de ventanas por EWMH (`agent/wm.js`, con su propio cliente X11). **Cerrar es
siempre el cierre normal** (`WM_DELETE_WINDOW`): la app pregunta por lo no guardado, y una ventana que no lo
entiende no ofrece cerrar. Nunca se mata un proceso. Las órdenes pasan por el mismo permiso y la misma clave
que un clic. Con dos ventanas que no se pueden distinguir, no se ofrece ninguna orden sobre ellas.

## Qué reusa

- **[`@dotrino/remote-agent`](https://github.com/imdotrino/dotrino-remote-agent)**: enlace con la
  bóveda (`enrollInteractive`), saludo contra el acta, sesión cifrada, revocación, renovación del
  papel, bitácora y autoactualización (`/update`).
- **[`@dotrino/proxy-client`](https://github.com/imdotrino/dotrino-proxy-client)**: el transporte, que
  además trocea lo grande (`parts`, ≥ 0.49.0) y el cliente D-Bus con el que se lee AT-SPI (`/dbus`).

## Protocolo

| Sentido | Payload |
|---|---|
| cliente → máquina | `scene` · `leave` · `raise {id}` (traer la ventana al frente) · `window {id,op,x?,y?}` (`op`: `close`·`minimize`·`maximize`·`restore`·`move`·`raise`; `x`,`y`: la esquina al mover) · `click {x,y,button?,double?}` · `press`/`release {x,y,button?}` · `move {x,y}` · `wheel {x,y,dy}` · `action {id,index?}` · `focus {id}` · `text {text}` · `key {keysym,mods?}` (`mods`: `shift`·`ctrl`·`alt`·`super`, ≥ 0.9.0) · `video {id\|null}` · `icon {id}` (el icono de la app de esa ventana, ≥ 0.8.0; X11 con `xprop`) · `unlock {code}` (la clave de la máquina, si tiene) |
| máquina → cliente | `scene {v,feat?,seq,screen,wins,nodes}` · `patch {seq,base,put,del,order?,screen?,wins?}` · `vframe {id,seq,key,rect,q,data}` · `icon {id,png\|null,code?}` (PNG en base64 de hasta 48 px; `null` = sin icono) · `unlocked` · `fail {code,message}` (`locked` = pide la clave; de una orden a una ventana: `not-allowed`, `window-not-found`, `no-window-manager`, `bad-input`) |

**Versiones (`@dotrino/compat`).** `v` es la declaración del agente (`{product,version,protocol,speaks}`).
La PWA enseña su versión y la del agente, y avisa si el agente no la manda (los publicados hasta
0.13.1), está en su lista de rotas o habla otro protocolo (`src/compat.js`). El aviso no bloquea, salvo
con otro protocolo: ahí no pinta la escena y cierra la sesión. Un cliente de antes ignora `v`.

**Ventanas de esta máquina (socket local, agente ≥ 0.7.0).** La app de escritorio (`desktop/`) le
habla al agente de su máquina por `remote-desktop.sock` en la carpeta del enlace (carpeta 0700,
socket 0600; `@dotrino/remote-agent/local`), en JSON por líneas, con el mismo protocolo. Además:
`machines` → `machines {list:[{sub,id,name}]}` (las otras máquinas con el agente encendido) y
`via {machine}` → `via {machine}`: desde ahí todo va a esa máquina y vuelve, y el agente local
entra en ella con su propio enlace (`agent/far.js`, sobre `@dotrino/remote-agent/far`). Lo primero
que llega es `hello {product,version}`; `resumed` avisa de que la sesión con la otra máquina se
rehízo. Sin `via`, la ventana usa el escritorio de esta máquina, sin clave.

**Funciones (`feat`).** `feat: ['window']` dice que esa máquina acepta `window`. Sin él (un agente de antes,
Wayland, sin gestor de ventanas) la página no enseña los botones. Un cliente de antes ignora lo nuevo.

Una ventana de `wins`: `{id, app, name, active, can?, min?, max?, modal?}`. `can`: qué permite ahora
(`close`, `minimize`, `maximize`, `move`). Una minimizada (`min`) va sin nodos.

Un nodo: `{id, p (padre), r (rol), n (nombre), t (texto), x, y, w, h, s (estados en letras), a (acciones), hole?, f?, l?}`.
`hole`: `1` = es imagen; `2` = la app no dice qué hay. `f`, la letra: `{z (px), k ('m' fija, 's' con remates), b
(negrita), c (color), g (fondo)}`; la de una ventana vale para el texto de dentro. `l`, dónde va cada renglón
respecto al nodo: `{x, y, d}` (el primero y la distancia) o la lista `[x, y, x, y…]`; `y` es el centro.
Un `patch` cuyo `base` no es la escena del cliente se rechaza (`stale`) y el cliente pide la escena
entera: no se pinta a medias. La lógica de diferencias (`agent/scene.js`) es la misma en las dos
puntas.

## Estructura

- **`index.html` + `src/`** — la PWA (Vite). `/` la portada; `/desktops` tus escritorios. `?demo`
  enseña una escena de ejemplo sin red ni perfil. `render.js` dibuja la escena; `winbar.js`, los botones
  de la ventana.
- **`agent/`** — `@dotrino/remote-desktop-agent` (Node, Linux): `atspi.js` lee el escritorio y
  genera ratón y teclado por AT-SPI; `desktop.js` relee solo las ventanas que cambian (eventos de
  accesibilidad + la lista de ventanas cada segundo); `scene.js` las diferencias; `index.js` la sesión
  y el socket local; `far.js` las otras máquinas para las ventanas de esta. `text.js` lee el texto y su
  letra, `tree.js` limpia el árbol y marca las zonas mudas, `roles.js` dice qué se pinta de cada rol (lo
  usa también la página). Lo de X11: `wm.js` lista las ventanas y les da órdenes, sobre `x11.js` (el
  cliente X11, sin dependencias); `raise.js` empareja títulos y busca la ventana de un icono, `icon.js` saca los iconos y `video.js` el vídeo de los huecos.
- **`android/`** (Kotlin) y **`ios/`** (SwiftUI, XcodeGen) — las versiones nativas del cliente. La PWA
  va delante; su versión es la de la PWA con la que están a la par (CONVENCIONES §16). Perfil,
  transporte y barra salen de `dotrino-native`, el submódulo **`native/`**.
- **`store/`** — las notas para App Review.
- **`desktop/`** — la app de escritorio (Rust + iced, Linux; portable como la de Terminal): lista de
  máquinas, la escena dibujada en un lienzo, barra de tareas, ratón y teclado, zoom, el vídeo de los
  huecos (OpenH264) y la clave de la máquina. No sabe de llaves ni de red: todo pasa por el agente
  local. `--name <n>` elige el agente si hay varios; `--this-machine` abre esta misma máquina solo
  para ver (prueba). Sale como `.deb` en las releases `desktop-v*` (`.github/workflows/desktop.yml`).

## Desarrollo

```sh
npm install && npm run dev           # la PWA (http://localhost:3410/desktops?demo)
npm run type-check && npm test       # tsc estricto sobre el JSDoc, y el juicio de versiones
npm run test:e2e                     # la página en Chromium sin ventana (Playwright), con un agente simulado

cd agent && npm install && npm run type-check && npm test  # el agente
node bin/cli.js                      # enlaza (pide la invitación de `dotrino-vault pair`) y corre
```

```sh
cd desktop && cargo test && cargo run --release   # la app de escritorio (necesita el agente ≥ 0.7.0 corriendo)
```

```sh
git submodule update --init native                          # dotrino-native, para Android e iOS
cd android && ./gradlew :app:testDebugUnitTest :app:assembleDebug
cd ios && xcodegen generate                                 # en una Mac
```

El agente corre **dentro de la sesión gráfica** del usuario: necesita su bus de sesión y el de
accesibilidad (`at-spi2-core`).

## Publicar

Nunca a mano. Lo hace la forja (`dotrino-forge`), y solo con commits y tags firmados:

- **La PWA**: cada push a `main` la construye y la despliega.
- **El agente**: el tag `agent-vX.Y.Z` publica `@dotrino/remote-desktop-agent` en el espejo de Dotrino,
  con SBOM, `npm-integrity.json` y firma. No está en npmjs.
- **La app de escritorio**: el tag `desktop-vX.Y.Z` saca el `.deb` (`.github/workflows/desktop.yml`,
  todavía en GitHub Actions).

`.github/workflows/ci.yml` solo comprueba (tipos, build y pruebas).

MIT.
