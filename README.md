# TrackIA

Carreras 3D arcade contra el cronómetro, con IAs que aprenden a conducir por neuroevolución y
fantasmas contra los que competir.

## Arrancar

Solo hace falta Python 3 y un navegador con WebGL 2. No hay que instalar ni compilar nada:

```bash
python3 server.py
```

Abre <http://localhost:8000>. En WSL funciona igual desde el navegador de Windows. Si el puerto
está ocupado: `python3 server.py --port 8080`.

| Tecla | Acción |
|---|---|
| ↑ ↓ ← → / WASD | Gas, freno y marcha atrás, giro |
| Espacio | Freno de mano: tócalo girando para derrapar |
| R | Reinicio instantáneo |
| Intro | Volver al último checkpoint |
| C / Esc | Cámara / pausa |

En el entrenamiento, Espacio inicia o pausa y C cambia de cámara.

## Por qué este stack

**JavaScript con módulos ES, Three.js y Web Workers**, más un servidor de Python sin dependencias.

- **Entrenar es barato:** lo que limita es la física, no el render. La simulación es código propio
  sobre arrays planos, sin motor de físicas ni memoria reservada por tick, y corre en varios hilos.
- **La misma simulación en todas partes:** jugador, IA, navegador y línea de comandos ejecutan
  `src/sim`. La IA no tiene ventajas ni una física simplificada.
- **Cero instalación:** Three.js y la fuente van en el repositorio; funciona sin conexión.

Godot o Unity darían mejor editor y gráficos, pero obligan a instalar el motor y a sortear su
bucle de física para simular miles de vueltas aceleradas.

## Estructura

```
server.py            Servidor local: archivos estáticos + guardado en data/
index.html, css/     Interfaz
src/sim/             Simulación, sin DOM ni Three.js
  config.js            Todos los parámetros del coche
  car.js, tire.js      Modelo de 4 ruedas: suspensión, carga y neumáticos
  timeline.js          Tiempo de un fantasma en cada punto de la pista (diferencial en vivo)
src/ai/              Red, algoritmo genético, recompensa, workers; sin DOM ni Three.js
  rivals.js            Historial de vueltas de IA y emparejamiento por tiempo
src/render/          Escenario, coches, cámaras (Three.js)
src/modes/           Menú, elección de rival, carrera y entrenamiento
src/ui/, storage/    HUD, gráficas, teclado, guardado
tools/train.mjs      Entrenamiento sin interfaz (Node, opcional)
tests/               Pruebas (Node, opcional)
data/models/         IAs guardadas, un JSON por IA; vienen tres por circuito
data/ghosts/         Tus récords (bórralos para empezar sin tiempos)
vendor/three/        Three.js
```

## Física del coche

Cuatro ruedas con muelle y amortiguador independientes, a 60 pasos por segundo. Cada rueda consulta
la altura de la pista bajo ella; su compresión da la carga, la carga da el agarre y el agarre, las
fuerzas. El cabeceo, el balanceo y la transferencia de pesos salen de ahí, no son animaciones.

- **Neumáticos:** frenar o acelerar gasta agarre lateral. Si pides más de lo que aguantan, bloquean o
  patinan en unas décimas y pierden hasta un 35 % de agarre. Clavar el freno a 145 km/h alarga la
  frenada un 12 % y casi anula la dirección: suelta la tecla un instante y vuelve a pisar. Hay un ABS y
  un control de tracción suaves que evitan la mitad del deslizamiento.
- **Equilibrio:** una rueda sobrecargada rinde menos, así que el eje que más peso transfiere pierde
  agarre antes. Soltar gas o frenar un poco dentro de la curva hace rotar el coche.
- **Pista:** las curvas entran y salen de forma progresiva y levantan el lado exterior, lo que empuja el
  coche hacia dentro y lo aprieta contra el suelo.
- **Pianos:** el borde pintado de las curvas se levanta 4 cm y tiene resaltes. La rueda que lo pisa
  pierde un 10 % de agarre y vibra: atajar por dentro compensa, apoyarse en el de fuera a fondo, no.
- **Aire:** la resistencia crece con el cuadrado de la velocidad. Fija la punta en unos 247 km/h y hace
  que soltar gas retenga mucho en rápidas y casi nada en lentas. La carga aerodinámica cae algo más
  sobre el eje trasero, que se asienta con la velocidad.

Todo se ajusta en `src/sim/config.js`. Recarga la página después de guardar.

| Si lo notas… | Parámetro (valor actual) | Prueba |
|---|---|---|
| Duro, seco | `springRate` (23000) | 18000–20000, con `suspensionTravel` 0.28 |
| Blando, barco | `springRate` (23000) | 30000–36000 |
| Rebota tras los baches | `damperRebound` (2900), `damperBump` (2100) | 3800 y 2700 |
| Se inclina demasiado | `antiRollFront` (3500), `antiRollRear` (7000) | súbelas juntas: 6000 y 11000 |
| Resbaladizo en general | `grip` (2.13) | 2.25–2.4 |
| Se va recto (subvira) | `antiRollRear` (7000) | 10000–12000 |
| La trasera se va al soltar gas o frenar | `antiRollFront` (3500), `rearGripBonus` (1.1) | 9000 o 1.16 |
| El freno bloquea demasiado | `brakeAssist` (0.5) | 0.8 |
| Quieres más reto al frenar | `brakeAssist` (0.5) | 0 |
| Pierde tracción al salir de curvas lentas | `tractionAssist` (0.5) | 0.8 |
| El freno de mano derrapa poco | `handbrakeGrip` (0.62) | 0.5 |
| La trasera baila en curvas rápidas | `aeroFront` (0.42) | 0.35 |
| Corre poco en recta | `airDrag` (0.0014) | 0.001 (punta de 263 km/h) |
| Los pianos sacuden demasiado o poco | `kerbBumps` (0.01), `kerbRise` (0.04) | 0.005 y 0.02, o 0.015 y 0.06 |
| Los pianos resbalan demasiado | `kerbGrip` (0.9) | 0.97 |
| Trompos al derrapar | `spinAssist` (22), `counterSteer` (0.45) | 35 y 0.6 |

Cambia un valor cada vez, un 10–20 %. Al cambiar la física, los récords hechos con la anterior dejan
de ser comparables: se ocultan, pero no se borran, y vuelven si restauras los valores. Los tiempos de
las IAs se recalculan solos; si alguna ya no llega a meta, cárgala y entrénala un poco más.

## Récords y duelos

En **Competir** eliges contra quién:

- **Mi mejor tiempo:** tu propio fantasma.
- **IA de tu nivel:** la vuelta de IA más cercana a tu récord. Puedes limitar el margen o escoger otra
  de las más parecidas.
- **Mejor IA:** la más rápida guardada en ese circuito.
- **Varios fantasmas:** hasta seis a la vez.

Al entrenar se archiva una vuelta cada vez que el mejor tiempo baja un 2 %, y **Guardar IA** guarda
todo ese historial. Por eso con una sola IA ya hay rivales de muchos niveles. Si ganas, el resumen
de meta ofrece la siguiente más rápida.

El diferencial compara tu tiempo con el del rival en el mismo punto de la pista: verde y negativo,
vas por delante.

## Cómo aprenden

Cada coche lleva una red de 21 entradas, 16 neuronas y 3 salidas (volante, gas, freno) y decide 20
veces por segundo. No usa imágenes ni conoce el circuito de antemano. Recibe:

| Grupo | Entradas |
|---|---|
| Movimiento | velocidad, deslizamiento lateral, velocidad angular |
| Neumáticos | deslizamiento delantero (subviraje) y trasero (sobreviraje), carga vertical, **bloqueo delantero**, **bloqueo o patinaje trasero** |
| Situación | posición y ángulo en la pista, volante, pendiente |
| Lo que viene | margen sobre la velocidad orientativa, **peralte 15 m más adelante** y giro del trazado en siete franjas hasta 125 m |

Las marcadas en negrita son las más recientes. Sin las de bloqueo, la red no sabría que está pisando
demasiado el freno; sin la del peralte, no podría distinguir una curva con apoyo de una plana. La
velocidad orientativa también cuenta con el peralte.
Si añades sensores, hazlo en `Driver.decide` y sube `MODEL_FORMAT`: las redes guardadas dejan de valer.

En cada generación se conservan los mejores y el resto son cruces y mutaciones de ellos. La
población se reparte en islas (`src/ai/genetic.js`) para que no se estanque entera en la misma
mala idea; si pasan 12 generaciones sin avanzar y nadie acaba, la peor isla empieza de cero.

Los workers simulan la generación completa sin render y la pantalla reproduce las trayectorias.
Por eso acelerar o pausar no altera el resultado, y en **Máx.** el entrenamiento va por delante de
lo que se ve.

## Ajustar la recompensa

Se edita en **Entrenar IA → Función de recompensa** o en `DEFAULT_REWARD` (`src/ai/fitness.js`). Se
aplica desde la siguiente generación.

| Si las IAs… | Prueba a |
|---|---|
| se paran o avanzan muy despacio | Subir la *media mínima exigida* a 18–20 o bajar *eliminar si se atasca* a 1,5 s |
| se estrellan siempre en la misma curva | Bajar *velocidad media* a 0 y subir la población a 400–500 |
| acaban, pero ya no mejoran | Subir *por segundo ganado* a 80 y bajar *multa por volantazos* a 5 |
| recortan por el arcén | Subir *multa por segundo en arcén* a 40–60 |
| van dando bandazos | Subir *multa por volantazos* a 60–100 |
| siguen atascadas tras ~150 generaciones | *Empezar de cero* (es otra semilla) o cargar una IA de otro circuito |

Regla general: acabar debe valer siempre más que no acabar. Si subes mucho las multas, sube también
*prima por acabar*. No se puede hacer trampa saltándose checkpoints: el progreso se mide sobre el
eje y por tramos contiguos.

## Añadir o cambiar un circuito

Edita `src/sim/tracks.js`. Un circuito es una cadena de bloques: `S4` recta, `L2`/`R2` curva de 90°
con ese radio, `XL3/1` chicane, y `+6`/`-6` para subir o bajar metros. Debe volver al punto de
partida; si no, el error dice dónde termina. `banking` son los grados de peralte de las curvas más
cerradas, y las transiciones entre recta y curva se generan solas. Al cambiar un trazado, sus récords dejan de aplicarse.

## Con Node 20 o superior (opcional)

```bash
node tools/train.mjs --track costa --generations 500 --population 300 --name "IA nocturna"
```

```bash
node tools/train.mjs --resume base-costa-experta --generations 500
```

```bash
npm test
```

## Licencias de terceros

Three.js (MIT, `vendor/three/LICENSE`) y Barlow Condensed (OFL, `css/fonts/OFL.txt`).
