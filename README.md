# TrackIA

Carreras 3D arcade con IAs que aprenden a conducir por neuroevolución. Dos modalidades:

- **Contrarreloj:** solo en pista, contra el cronómetro o contra fantasmas. Circuitos Valle, Costa, Cumbre, Nordschleife e Imola.
- **Carrera:** parrilla, vueltas y contacto real contra hasta siete IAs entrenadas para competir en
  grupo. Circuitos Ribera, Llanura y Cantera, de 22 a 24 m de ancho, Nordschleife e Imola. Sin fantasmas.

En las dos se elige coche: **F1** o **Turismo**, y el turismo con tracción **delantera** o **trasera**. Cada
uno tiene su física, sus récords, sus fantasmas y sus IAs.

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
| Intro | Volver al último checkpoint (contrarreloj) o a la pista (carrera) |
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
  vehicles.js          Los coches: una ficha de números por cada uno
  config.js            Lo común a todos: gravedad, pianos, choques
  tracks.js            Circuitos y modalidad de cada uno (`mode`)
  car.js, tire.js      Modelo de 4 ruedas: suspensión, carga y neumáticos
  race.js, lap.js      Contrarreloj: una vuelta de un coche
  grand-prix.js        Carrera: parrilla, vueltas, clasificación y culpa de cada toque
  slipstream.js        Rebufo y aire sucio
  contact.js           Choques entre coches y contra los muros
  timeline.js          Tiempo de un fantasma en cada punto de la pista (diferencial en vivo)
src/ai/              Red, algoritmo genético, recompensa, workers; sin DOM ni Three.js
  rivals.js            Historial de vueltas de IA y emparejamiento por tiempo
  racing/              IA de carrera: radar, piloto, recompensa, mangas, entrenador y modelo
src/render/          Escenario, coches, cámaras (Three.js)
src/modes/           Menú y pantallas. Contrarreloj: rival-picker, race-mode, training-mode.
                     Carrera: race-setup, grand-prix-mode, race-lab-mode
src/ui/, storage/    HUD, gráficas, teclado, guardado
tools/train.mjs      Entrenamiento sin interfaz (Node, opcional)
tests/               Pruebas (Node, opcional)
data/models/         IAs guardadas, un JSON por IA; por cada coche vienen tres por circuito de contrarreloj y una parrilla por cada uno de carrera
data/ghosts/         Tus récords (bórralos para empezar sin tiempos)
vendor/three/        Three.js
```

## Los coches

| | F1 | Turismo FWD | Turismo RWD |
|---|---|---|---|
| Peso | 760 kg | 1250 kg | 1250 kg |
| Peso delante / detrás | 46 / 54 % | 59 / 41 % | 50 / 50 % |
| Altura del centro de gravedad | 0,24 m | 0,42 m | 0,42 m |
| Tracción | trasera | delantera | trasera |
| Reparto de frenada, delante | 64 % | 74 % | 68 % |
| Carga aerodinámica a 180 km/h | +63 % del peso | +9 % | +9 % |
| Muelle por rueda | 52 000 N/m | 26 000 N/m | 26 000 N/m |
| Barra estabilizadora, del. / tras. | 8000 / 9000 | 5000 / 12 000 | 7000 / 8000 |
| Agarre (`grip`), y extra atrás | 1,95 · ×1,11 | 1,8 · ×1,06 | 1,75 · ×1 |
| Agarre que queda al deslizar | 76 % | 88 % | 88 % |
| Agarre lateral que gasta el gas a fondo (`driveLoss`) | 90 % | 85 % | 85 % |
| Autoblocante (`diffLock`) | 0,8 | 0 | 0,5 |
| Control de tracción | 50 % | 30 % | 10 % |
| 0–180 km/h y punta | 3,4 s · 278 km/h | 6,5 s · 210 km/h | 5,0 s · 215 km/h |

- **F1:** en rápidas la carga aerodinámica casi dobla el agarre; en lentas no hay ayuda. Por debajo de unos
  130 km/h, mantener el gas con el volante girado cruza el coche unos 30° en medio segundo largo. Por encima de
  180, aguanta a fondo.
- **Turismo FWD:** el mismo neumático gira y empuja. A fondo en plena curva gira entre un 20 y un 30 % menos
  y se va de morro, pero nunca se cruza. Levanta el pie y vuelve a entrar. Al patinar, el volante tira un poco.
- **Turismo RWD:** el gas también lo cruza en curvas lentas y medias, pero menos (unos 20°) y más despacio. Con
  medio gas solo se insinúa.

**Para corregir un derrape:** suelta el gas y gira hacia donde se va la trasera. **Para que no llegue:** da toques
cortos al gas a la salida de la curva; la tecla tarda 0,6 s en llegar a fondo.

Los turismos se inclinan unos 5° en curva y hunden 4° el morro al frenar; el F1, alrededor de uno.

## Física

Cuatro ruedas con muelle y amortiguador independientes, a 60 pasos por segundo. Cada rueda consulta
la altura de la pista bajo ella; su compresión da la carga, la carga da el agarre y el agarre, las
fuerzas. El cabeceo, el balanceo y la transferencia de pesos salen de ahí, no son animaciones. El código es el
mismo para todos los coches, sin casos especiales: lo que los distingue son los números de su ficha.

- **Círculo de fricción:** lo que una rueda gasta en acelerar o frenar ya no lo tiene para sujetar el coche. En un
  tracción trasera, el autoblocante manda el par a la rueda exterior, que es la que aguanta la curva: por eso el gas suelta la trasera.
- **Neumáticos:** frenar o acelerar gasta agarre lateral. Si pides más de lo que aguantan, bloquean o
  patinan en unas décimas y pierden hasta un 35 % de agarre (28 % en los turismos). Clavar el freno a 145 km/h
  alarga la frenada del F1 un 13 % y casi anula la dirección: suelta la tecla un instante y vuelve a pisar.
- **Equilibrio:** una rueda sobrecargada rinde menos, así que el eje que más peso transfiere pierde
  agarre antes. Soltar gas o frenar un poco dentro de la curva hace rotar el coche.
- **Pista:** las curvas entran y salen de forma progresiva y levantan el lado exterior, lo que empuja el
  coche hacia dentro y lo aprieta contra el suelo.
- **Pianos:** el borde pintado de las curvas se levanta 4 cm y tiene resaltes. La rueda que lo pisa
  pierde un 10 % de agarre y vibra.
- **Aire:** la resistencia crece con el cuadrado de la velocidad: fija la punta y hace que soltar gas
  retenga mucho en rápidas y casi nada en lentas.
- **Teclado:** el gas y el freno suben en unas décimas, así que los toques cortos dosifican.

### Ajustar un coche

Cada coche es una tabla de `src/sim/vehicles.js`. `TOURING` es la base de los dos turismos y `TOURING_FWD`
y `TOURING_RWD` solo listan lo que cambia. Los pianos se ajustan en `WORLD` (`src/sim/config.js`). Recarga la página después de guardar.

| Si lo notas… | Parámetro | F1 | FWD | RWD | Prueba |
|---|---|---|---|---|---|
| Resbaladizo en general | `grip` | 1.95 | 1.8 | 1.75 | +0.1 |
| **Más o menos nervio con el gas** | `tractionAssist` | 0.5 | 0.3 | 0.1 | −0.15 más nervio, +0.15 menos |
| | `rearGripBonus` | 1.11 | 1.06 | 1 | −0.03 más nervio, +0.03 menos |
| | `driveLoss` | 0.9 | 0.85 | 0.85 | 0.95 o 0.7 |
| | `diffLock` | 0.8 | 0 | 0.5 | 0 = casi no se cruza con gas |
| | `torqueCurve` | 1 | 1 | 1.5 | más alto = más empuje a media velocidad |
| Cuesta corregir el derrape | `counterSteer`, `spinAngle` | 0.5, 0.32 | 0.45, 0.5 | 0.65, 0.3 | más y menos, respectivamente |
| El gas del teclado va brusco o lento | `GAS_BITE`, `GAS_PRESS` (`src/ui/input.js`) | 0.4, 1 | | | 0.3 y 0.8, o 0.5 y 1.5 |
| Se pierde de golpe | `slideGrip`, `peakSlip` | 0.76, 0.13 | 0.88, 0.18 | 0.88, 0.18 | súbelos |
| Se va de morro con gas (FWD) | `driveLoss` | | 0.85 | | 0.7 |
| Se va de morro sin gas | `antiRollRear` | 9000 | 12000 | 8000 | +3000 |
| El volante tira al patinar | `torqueSteer` | 0 | 0.03 | 0 | 0.01, o 0 para quitarlo |
| Se inclina mucho o poco | `springRate`, `gravityHeight` | 52000, 0.24 | 26000, 0.42 | 26000, 0.42 | ±20 % |
| Rebota tras los baches | `damperRebound` | 4300 | 3200 | 3200 | +30 % |
| Dirección nerviosa o perezosa | `steerRate` | 8 | 5 | 5 | ±2 |
| Poco apoyo en rápidas | `downforce` | 0.0035 | 0.0005 | 0.0005 | +20 % |
| La trasera baila en rápidas | `aeroFront` | 0.42 | 0.3 | 0.3 | −0.06 |
| Corre poco en recta | `airDrag`, `maxSpeed` | 0.0014, 112 | 0.0016, 88 | 0.0016, 80 | baja el aire o sube la punta |
| El freno bloquea demasiado | `brakeAssist` | 0.5 | 0.5 | 0.5 | 0.8 |
| La trasera se cruza al frenar | `brakeFront` | 0.64 | 0.74 | 0.68 | +0.05 |
| Trompos al derrapar | `spinAssist`, `counterSteer` | 22, 0.5 | 22, 0.45 | 22, 0.65 | 35 y 0.7 |

Cambia un valor cada vez, un 10–20 %. Al retocar un coche, solo los récords de **ese** coche dejan de ser
comparables: se ocultan, no se borran, y vuelven si restauras los valores. Los tiempos de las IAs se recalculan
solos; si alguna ya no llega a meta, cárgala y entrénala un poco más. Los récords anteriores a las categorías
siguen en `data/ghosts/`, pero son de otra física y no se enseñan.

Para añadir otro coche, crea su ficha, añádelo a `VEHICLES` y elige su carrocería (`look`) en
`src/render/car-mesh.js`. El menú, los récords y los entrenamientos lo recogen solos.

## Récords y duelos

Solo compites contra vueltas hechas con el mismo coche. En **Competir** eliges contra quién:

- **Mi mejor tiempo:** tu propio fantasma.
- **IA de tu nivel:** la vuelta de IA más cercana a tu récord. Puedes limitar el margen o escoger otra
  de las más parecidas.
- **Mejor IA:** la más rápida guardada en ese circuito con ese coche.
- **Varios fantasmas:** hasta seis a la vez.

Al entrenar se archiva una vuelta cada vez que el mejor tiempo baja un 2 %, y **Guardar IA** guarda
todo ese historial. Por eso con una sola IA ya hay rivales de muchos niveles. Si ganas, el resumen
de meta ofrece la siguiente más rápida.

El diferencial compara tu tiempo con el del rival en el mismo punto de la pista: verde y negativo,
vas por delante.

## Nordschleife

El Nürburgring antiguo, a escala real y en las dos modalidades: 20,8 km por vuelta, unos 290 m de desnivel y sus 42
tramos con nombre, que van apareciendo sobre el mapa. El trazado sale de OpenStreetMap; las alturas, los rasantes y el
peralte de cada curva, de un modelo láser del terreno de un metro de detalle.

- **No se cae nadie:** hay guardarraíles también en contrarreloj. **Intro** te devuelve al último de los 39 checkpoints.
- **Ancho:** 11 m en contrarreloj y 15 m en carrera. El de verdad mide entre 7 y 12: se ha ensanchado para poder adelantar.
- **Carrera:** 1, 2 o 3 vueltas. Se recuerdan aparte de las de los demás circuitos.

Los datos están en `src/sim/nordschleife.js` y `src/render/eifel.js`; el terreno y el bosque los dibuja `src/render/terrain.js`.

## Imola

El Autodromo Enzo e Dino Ferrari con su trazado actual, también a escala real y en las dos modalidades: 4,9 km y 34 m de
desnivel, de la subida a Piratella a la bajada de Rivazza. El trazado sale de OpenStreetMap; las alturas y los peraltes,
de un modelo láser del terreno de 50 cm de detalle.

- **Ancho:** 12 m en contrarreloj y 15 m en carrera, con 4 m de grava a cada lado y guardarraíles. El de verdad mide entre 10 y 15.
- **Variante Alta:** sus dos curvas son algo más abiertas que las reales, hasta 4 m, para que la física vaya fina.

Los datos están en `src/sim/imola.js` y `src/render/santerno.js`.

## Carrera

| Circuito | Tipo | Largo y ancho | Cómo es |
|---|---|---|---|
| Ribera | Equilibrado | 1815 m · 22 m | Recta larga, una frenada fuerte y curvas rápidas enlazadas |
| Llanura | Alta velocidad | 2420 m · 24 m | Rectas de 500 y 340 m para ir a rebufo, curvas largas de apoyo y dos frenadas fuertes |
| Cantera | Técnico | 2122 m · 22 m | Tres horquillas, chicanes y enlazadas, con una recta donde adelantar |
| Nordschleife | Resistencia | 20 772 m · 15 m | El Nürburgring antiguo. Estrecho, ciego y sin escapatorias |
| Imola | Clásico | 4902 m · 15 m | Rápido, con subidas y bajadas, y chicanes donde frenar tarde |

Llanura y Cantera tienen desniveles suaves y escapatoria entre la pista y el muro. Se definen en
`src/sim/tracks.js`. Cada circuito lleva pilotos entrenados para cada coche.

En **Carrera** eliges dificultad, rivales (1 a 7), puesto de salida y vueltas. La dificultad cambia lo
cerca del límite que conducen: Experto va al máximo, y Difícil, Medio y Fácil ruedan un 4, un 9 y un 15 % más
lentos, porque frenan antes y apuran menos las curvas. En recta todos van a fondo. El menú enseña el tiempo por vuelta de cada nivel.

Los rivales llevan tu mismo coche. Con un turismo puedes elegir **Mezcla FWD y RWD**: se alternan los dos, cada uno
con sus pilotos. Los F1 y los turismos nunca se mezclan.

- **Contacto:** los coches se apoyan y se empujan con poco rebote. Un roce no hace trompear; un
  alcance fuerte reparte la velocidad entre los dos. En los bordes hay muros, así que no se cae nadie.
- **Peso:** en un choque manda la masa de cada coche.
- **Rebufo:** hasta 50 m detrás de otro coche y en su línea, el aire frena hasta un 60 % menos. Pegado en una recta
  larga ganas de 20 a 30 km/h. No hay aviso en pantalla: se nota en la velocidad.
- **Aire sucio:** a menos de 18 m de otro F1 pierdes hasta un 25 % de carga aerodinámica. En curva
  rápida, separa la línea o deja hueco. A los turismos no les afecta.
- **Intro** te recoloca en la pista. Durante segundo y medio, y hasta que no tengas a nadie encima, no
  chocas con los demás.

Los choques se ajustan en `CONTACT` y el rebufo en `SLIPSTREAM` (`src/sim/config.js`); el aire sucio, con `dirtyAir` en la ficha del coche. No afecta a los tiempos de contrarreloj.

| Si lo notas… | Parámetro (valor actual) | Prueba |
|---|---|---|
| Un toque descoloca demasiado | `yawFactor` (0.45), `maxYawKick` (0.9) | 0.3 y 0.6 |
| Los choques no se sienten | `yawFactor` (0.45), `restitution` (0.12) | 0.7 y 0.25 |
| Los coches se enganchan al rozarse | `friction` (0.12) | 0.05 |
| Rebufo flojo o excesivo | `drag` (0.6) | 0.75, o 0.4 |
| Llega desde poca o mucha distancia | `length` (50 m) | 70, o 35 |
| Hay que ir demasiado alineado | `halfWidth` (1.8 m), `spread` (0.04) | 2.4 y 0.06 |
| El F1 pierde demasiado al seguir a otro | `dirtyAir` (0.25) | 0.12, o 0 para quitarlo |

### La IA de carrera

Es otra IA, con sus propios archivos (`src/ai/racing/`), su entrenador y su tipo de modelo
(`race-model`): ni las de contrarreloj aparecen en la parrilla ni al revés. Tiene dos capas:

1. **Ritmo** (`guide.js`): un piloto clásico sigue una trazada con su perfil de velocidad. Ambos se calculan con la
   geometría del circuito y el agarre del coche, así que sin entrenar ya completa la vuelta. Lo que aprende es a
   mejorarlos: mueve la trazada en 64 puntos o más (uno cada 38 m en los circuitos largos), decide cuánto agarre apurar en cada uno y añade una red pequeña que
   corrige volante, gas y freno.
2. **Tráfico:** una red que mira a los rivales y corrige a la anterior. Le indica a cuántos metros de su trazada ir y
   añade o quita volante, gas y freno. Con aire limpio no interviene.

La de tráfico recibe la distancia, el lado y la velocidad relativa del coche de delante y del de detrás;
la distancia y el lado del segundo por delante; quién va en paralelo a cada lado (los ángulos muertos);
la pista libre a izquierda y derecha; el rebufo; la frenada necesaria para no alcanzar al de delante; y
algo de contexto (velocidad, posición y curvas próximas).

También sabe si el carril de cada lado **ya es de otro**, aunque solo asome el morro o esté a punto.

Esa red se consulta con la escena y con su reflejo en un espejo, para que reaccione igual a un rival por la
izquierda que por la derecha. Sin eso cogía la manía de irse siempre hacia el mismo lado.

#### Dejar espacio

Por encima de las dos capas hay una regla fija, en `src/ai/racing/give-room.js`, que se cumple siempre:

- **De quién es el carril:** de quien ya va en paralelo, aunque solo asome el morro, y de quien llega por
  otro carril y va a asomar enseguida. Hasta ese momento la IA puede defenderse.
- **No se invade:** la IA solo se acerca de lado tan deprisa como para poder parar a la distancia de
  respeto. Si se pasa, corrige el volante y aparta su trazada, en vez de insistir en volver a ella.
- **Por dentro de una curva con alguien por fuera, frena antes,** para no abrirse hasta él.
- **No alcanza por detrás:** si no le da tiempo a esquivar, frena.
- **Busca el rebufo** (`tow.js`): en recta se pone detrás de quien lleva delante y, cuando va a alcanzarlo, sale por el
  lado con más pista. Se ajusta en `TOW`.
- **Sale sola de un atasco** (`recover.js`): si queda parada contra el muro, da marcha atrás, endereza y vuelve
  a la pista dosificando el gas para no cruzarse.
- **Sin volantazos:** lo que decide la red de tráfico se aplica poco a poco, y que le ataquen no le hace ir
  más rápido que su nivel de dificultad.

| Si… | En `ROOM` (valor actual) | Prueba |
|---|---|---|
| quieres más aire entre coches | `margin` (2.4 m) | 3 |
| aún se cierra cuando estás llegando | `noseTime` (1.2 s), `noseReach` (7 m) | 1.6 y 10 |
| cede demasiado pronto y no se defiende | `noseTime` (1.2 s), `noseMax` (22 m) | 0.7 y 12 |
| se abre hacia ti a la salida de las curvas | `hold` (0.89) | 0.84 |
| te da por detrás al frenar | `follow` (6 m/s²) | 4 |
| se aparta con movimientos bruscos | `gain` (0.4) | 0.25 |

Estos cambios se notan al recargar, sin volver a entrenar. Si son grandes, entrena un rato más a los
pilotos para que se acostumbren.

#### Entrenamiento

Aprende por fases, y pasa sola de una a otra:

| Fase | Qué hace |
|---|---|
| Ritmo en solitario | Afina trazada y velocidad en tres mangas de dos vueltas: una limpia al límite y dos apartado de su línea, para no trompear cuando el tráfico lo mueva |
| Duelos | 24 escenas de 12 s con tres coches. Las multas por contacto se rebajan para que se atreva a adelantar |
| Pelotón | 24 escenas de 14 s con cinco coches y multas completas |

**En los circuitos largos el ritmo se puntúa por trozos.** En el Nordschleife hay más de mil pesos y la vuelta dura cinco minutos:
con una sola nota, una curva mejor se perdería entre las demás. Cada punto de la trazada se juzga por lo que se tarda en su trozo
y en los dos vecinos (`Splits`, en `race-evaluator.js`). Son mangas de una vuelta lanzada en vez de dos.

**Un piloto de otro circuito sirve de partida:** se aprovecha cómo lleva el coche y cómo convive, y la trazada se aprende de nuevo.

**Todos los pilotos de una generación corren las mismas escenas,** contra los mismos rivales (el piloto medio de esa
generación). Así la diferencia de nota es mérito suyo. Las escenas cambian en cada generación. De cada cuatro, una es una salida
de parrilla, dos arrancan con el grupo lanzado y un rival que no mira a nadie, y otra es para **aprender a ser
adelantado**: por detrás llega un rival más rápido (`lane-driver.js`) que mantiene un carril paralelo, como haría un jugador.

Las dos capas usan una estrategia evolutiva (`strategy.js`): mantiene un piloto medio y lo mueve hacia el promedio
de las variaciones que mejor resultado dan. Al guardar, los 24 mejores pasan un examen aparte de 48 escenas y se
quedan ocho, uno por coche: por eso no conducen todos igual.

También al guardar se calibra la **dificultad** (`rateLevels`, en `crew.js`): se busca con cuánta prudencia ruedan un 4, un
9 y un 15 % más lentos que al límite. La prudencia resta velocidad en curva y adelanta las frenadas; en recta todos van a fondo.

La recompensa está en `RACE_REWARD` (`src/ai/racing/race-reward.js`) y en el panel de entrenamiento.
Tres puntos equivalen a un metro. En un toque, la culpa es de quien va detrás, salvo que el de delante se
le haya cruzado desde otro carril; en paralelo, de quien se mueve hacia el otro. Si el golpeado ya tenía ese
sitio, hay una multa extra. Defenderse solo puntúa mientras el carril no sea del rival.

| Si los pilotos… | Prueba a |
|---|---|
| no adelantan nunca | Subir *por adelantamiento limpio* a 1600 |
| chocan demasiado | Subir *multa por toque provocado* a 1500 |
| cierran la puerta a quien ya está al lado | Subir *multa por segundo cerrando el hueco* a 500 y *extra por quitarle el sitio a otro* a 1200 |
| mueven demasiado el volante en grupo | Subir *multa por volantazos* a 60 |
| se dejan pasar sin defenderse | Subir *por defenderse de un rival* a 700 |

## Cómo aprenden

Esto vale para las de contrarreloj; las de carrera usan otro método (ver arriba).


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
Si añades sensores, hazlo en `Driver.sense` y sube `MODEL_FORMAT`: las redes guardadas dejan de valer.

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
| se apoyan en los guardarraíles para girar (Nordschleife, Imola) | Subir *multa por golpe al muro* a 400 |
| van dando bandazos | Subir *multa por volantazos* a 60–100 |
| siguen atascadas tras ~150 generaciones | *Empezar de cero* (es otra semilla) o cargar una IA de otro circuito |

Regla general: acabar debe valer siempre más que no acabar. Si subes mucho las multas, sube también
*prima por acabar*. No se puede hacer trampa saltándose checkpoints: el progreso se mide sobre el
eje y por tramos contiguos.

## Añadir o cambiar un circuito

Edita `src/sim/tracks.js`. `mode` decide su modalidad y, con ella, qué enseña el menú: `TIME_TRIAL` o
`GRID_RACE`. Un circuito de carrera necesita su propia IA por coche: entrénala desde el menú. Un circuito es una cadena de bloques: `S4` recta, `L2`/`R2` curva de 90°
con ese radio, `XL3/1` chicane, y `+6`/`-6` para subir o bajar metros. Debe volver al punto de
partida; si no, el error dice dónde termina. `banking` son los grados de peralte de las curvas más
cerradas, y las transiciones entre recta y curva se generan solas. Al cambiar un trazado, sus récords dejan de aplicarse.

Para un circuito real, `path` sustituye a `layout`: puntos medidos con su altura y su peralte, como en `src/sim/nordschleife.js`.

## Con Node 20 o superior (opcional)

```bash
node tools/train.mjs --track costa --generations 500 --population 300 --name "IA nocturna"
```

```bash
node tools/train.mjs --resume base-costa-experta --generations 500
```

```bash
node tools/train.mjs --track ribera --car turismo-rwd --generations 1000 --name "Mi parrilla"
```

`--car` admite `f1` (el de por defecto), `turismo-fwd` y `turismo-rwd`. Una IA de contrarreloj de otro coche sirve como
punto de partida con `--resume`.

```bash
npm test
```

## Licencias de terceros

- Trazado y nombres del Nordschleife (`src/sim/nordschleife.js`): © colaboradores de
  [OpenStreetMap](https://www.openstreetmap.org/copyright), licencia ODbL 1.0.
- Alturas y peraltes del Nordschleife (`src/sim/nordschleife.js`, `src/render/eifel.js`): ©GeoBasis-DE / LVermGeoRP 2026,
  [dl-de/by-2-0](https://www.govdata.de/dl-de/by-2-0), www.lvermgeo.rlp.de (datos modificados).
- Trazado y nombres de Imola (`src/sim/imola.js`): © colaboradores de [OpenStreetMap](https://www.openstreetmap.org/copyright), licencia ODbL 1.0.
- Alturas y peraltes de Imola (`src/sim/imola.js`, `src/render/santerno.js`): Regione Emilia-Romagna, DTM RER 2022,
  [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/) (datos modificados).
- Esquina sureste del relieve de Imola (`src/render/santerno.js`): Tarquini S., Isola I., Favalli M., Battistini A., Dotta G.,
  [TINITALY 1.1](https://doi.org/10.13127/tinitaly/1.1), INGV, 2023, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (datos modificados).

Three.js (MIT, `vendor/three/LICENSE`) y Barlow Condensed (OFL, `css/fonts/OFL.txt`).
