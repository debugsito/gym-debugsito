/** Guía del entrenador — contenido fijo en español. */

export type GuideSection = {
  id: string;
  title: string;
  body: string[];
  steps?: string[];
};

export const GUIDE: GuideSection[] = [
  {
    id: 'que-es',
    title: 'Qué es RUTA',
    body: [
      'RUTA es tu entrenador en el celular: te dice qué hacer hoy, cómo hacer cada ejercicio y cuánto descansar. No hace falta improvisar en el gym.',
      'El objetivo principal es bajar grasa (déficit calórico) sin perder músculo: entrenás con pesas + cardio suave, y comés un poco por debajo de tu mantenimiento.',
    ],
  },
  {
    id: 'plan',
    title: 'El plan completo (vista de pájaro)',
    body: [
      '1) Elegí un programa en Yo (si empezás: Full body 3×).',
      '2) Entrená los días que indica el programa. RUTA te rota el “día” cada vez que cerrás una sesión.',
      '3) En cada sesión: calentamiento → ejercicios con series → cardio si toca → enfriamiento.',
      '4) Anotá el peso que usaste. La próxima vez intentá repetir o subir un poquito.',
      '5) Fuera del gym: dormir 7–8 h y mantener el déficit la mayoría de días.',
    ],
  },
  {
    id: 'deficit',
    title: 'Bajar de peso: la regla que manda',
    body: [
      'El gym no “quema” la grasa solo. Para bajar de peso necesitás un déficit calórico: comer un poco menos de lo que gastás.',
      'Una meta realista: 0,25–0,5 % de tu peso corporal por semana (ej. 70 kg → ~0,2–0,35 kg/sem). Más rápido suele costar músculo y adherencia.',
      'Proteína: apuntá a ~1,6–2,2 g por kg de peso (ej. 70 kg → 110–150 g/día). Te ayuda a conservar músculo en déficit.',
      'Pasos / NEAT: caminar 7–10k pasos ayuda mucho y no destroza la recuperación.',
    ],
    steps: [
      'Pesate 1 vez por semana (mismo día, en ayunas).',
      'Si en 2 semanas no baja nada → restá ~200 kcal/día o sumá caminatas.',
      'Si estás agotado o el gym se cae → subí un poco la comida 1 semana.',
    ],
  },
  {
    id: 'sesion',
    title: 'Cómo es una sesión (paso a paso)',
    body: [
      'En Hoy vas a ver un solo ejercicio grande a la vez, con foto, pasos y series. Así no te perdés.',
    ],
    steps: [
      'Calentamiento (5–8 min): lo marcás cuando terminás.',
      'Ejercicio 1: leé “Cómo se hace”, elegí un peso con el que llegues al rango de reps con 1–2 reps en reserva.',
      'Completá cada serie y tocá el círculo ✓. Arranca el descanso solo.',
      'Cuando termines todas las series → Siguiente ejercicio.',
      'Al final: Cerrar sesión (guarda el progreso en este celular).',
    ],
  },
  {
    id: 'peso',
    title: 'Cómo elegir el peso',
    body: [
      'Primera vez en un ejercicio: empezá liviano. Preferible quedarte corto a lesionarte.',
      'El peso “bueno” es aquel con el que completás todas las series en el rango (ej. 8–10) y te quedan 1–3 repeticiones posibles (RIR).',
      'Si en la última serie te sobran muchas reps → la próxima subí 2,5–5 kg (o el salto mínimo de la máquina).',
      'Si no llegás al mínimo del rango → bajá el peso.',
    ],
  },
  {
    id: 'descanso',
    title: 'Descansos y técnica',
    body: [
      'Los descansos de RUTA están pensados para fuerza/hipertrofia en déficit: 60–150 s según el ejercicio.',
      'No apures la barra. Controlá la bajada (1–3 s). Respirá: exhalá al empujar/tirar.',
      'Dolor agudo en articulación = parar. Molestia muscular de trabajo = normal. Ante duda, priorizá la variante más segura o cambiá el ejercicio.',
    ],
  },
  {
    id: 'semana',
    title: 'Descanso entre días',
    body: [
      'Full body 3×: ideal L–X–V (o cualquier patrón con al menos un día libre entre sesiones).',
      'Upper/Lower 4×: ej. L–M–J–V.',
      'PPL 6×: solo si dormís y recuperás bien; si no, bajá a 4–5 días.',
      'Día libre: caminá, dormí, no hace falta “cardio castigo”.',
    ],
  },
  {
    id: 'progreso',
    title: 'Progresión (cómo mejorar)',
    body: [
      'Anotá kg × reps cada sesión. Eso es tu bitácora.',
      'Prioridad: primero sumar reps dentro del rango; después subir peso.',
      'Cada 6–8 semanas podés repetir una semana más fácil (deload: −20–30 % peso) si estás muy fatigado.',
    ],
  },
];

export const WARMUP_DEFAULT = [
  '2–3 min de bici, elíptica o marcha en cinta (sudor ligero).',
  'Círculos de brazos y hombros × 10.',
  'Sentadillas sin peso × 15.',
  '1 serie suave del primer ejercicio (peso muy liviano).',
];

export const COOLDOWN_DEFAULT = [
  '2–3 min caminando suave.',
  'Estirá pecho, dorsales y flexores de cadera 20–30 s por lado.',
  'Agua y, si podés, una comida con proteína en las próximas horas.',
];
