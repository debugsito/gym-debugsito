/** Runtime EN overlays for programs + guide. Spanish remains source of truth. */

import { GUIDE, type GuideSection } from './guide';
import { getLang } from './i18n';
import { PROGRAMS, programById } from './programs';
import type { DayPlan, Program, Slot } from './types';

const DAY_EN: Record<string, { label: string; focus: string; goal: string }> = {
  'full3:a': {
    label: 'Day A',
    focus: 'Push + legs',
    goal: 'Squat and bench (or variants), unilateral back and core. Finish with easy cardio.',
  },
  'full3:b': {
    label: 'Day B',
    focus: 'Pull + posterior',
    goal: 'Posterior chain, vertical pull and incline chest. Cardio on incline walk.',
  },
  'full3:c': {
    label: 'Day C',
    focus: 'Mix + metabolic',
    goal: 'Leg and back volume, bodyweight push, more active finisher.',
  },
  'ul4:u1': { label: 'Upper 1', focus: 'Chest · back · shoulder', goal: 'Push strength and horizontal/vertical pull.' },
  'ul4:l1': { label: 'Lower 1', focus: 'Quads · glutes', goal: 'Squat priority + hip drive.' },
  'ul4:u2': { label: 'Upper 2', focus: 'Volume + arms', goal: 'Higher reps and biceps/triceps work.' },
  'ul4:l2': { label: 'Lower 2', focus: 'Posterior + unilateral', goal: 'Deadlift + lunges. Core and cardio finisher.' },
  'ppl:push': { label: 'Push', focus: 'Chest · shoulder · triceps', goal: 'Everything that presses: bench, OHP, laterals, triceps.' },
  'ppl:pull': { label: 'Pull', focus: 'Back · biceps · rear delts', goal: 'Heavy pulls + face pulls for healthy shoulders.' },
  'ppl:legs': { label: 'Legs', focus: 'Quads · hamstrings · glutes', goal: 'Full legs. Optional short cardio if you have energy.' },
  'home:h1': { label: 'Home A', focus: 'Full body', goal: 'Push, lunges, unilateral pull and core.' },
  'home:h2': { label: 'Home B', focus: 'Posterior + core', goal: 'Hinges, rows and trunk work with minimal gear.' },
  'home:h3': { label: 'Home C', focus: 'Metabolic', goal: 'Higher density bodyweight + light cardio.' },
};

const PROG_EN: Record<
  string,
  { blurb: string; forWho: string; howItWorks: string[]; progression: string[] }
> = {
  full3: {
    blurb: 'Three days a week. Ideal to start losing fat without living in the gym.',
    forWho: 'If you’re new, returning after time off, or want something simple you can stick to.',
    howItWorks: [
      'Train 3 days (e.g. Mon / Wed / Fri).',
      'Each session hits nearly the whole body: legs, push, pull and core.',
      'After you finish a session, RUTA advances the day (A → B → C → A…).',
      'Off days: walk and recover. No hard second workout needed.',
    ],
    progression: [
      'Log the weight of every set.',
      'When you hit the top of the range (e.g. 10/10) on all sets → add weight next time.',
      'If a move hurts, use Swap for another option of the same muscle.',
    ],
  },
  ul4: {
    blurb: 'Four days: upper / lower. More volume once full-body feels easy.',
    forWho: 'You can train 4×/week and recover between sessions.',
    howItWorks: [
      'Alternate Upper and Lower across the week.',
      'Heavier compounds early, accessories later.',
      'RUTA rotates U1 → L1 → U2 → L2.',
    ],
    progression: [
      'Add weight when top reps are clean.',
      'Keep 1–2 reps in reserve on compounds.',
    ],
  },
  ppl: {
    blurb: 'Push / Pull / Legs — up to 6 days if recovery allows.',
    forWho: 'Experienced lifters who like frequency and can sleep/eat well.',
    howItWorks: [
      'Push, Pull, Legs, then repeat.',
      'Skip a day if sore — consistency beats hero sessions.',
    ],
    progression: [
      'Track top sets; bump load weekly when possible.',
      'Deload if performance stalls two weeks.',
    ],
  },
  home: {
    blurb: 'Minimal gear: bodyweight, dumbbells or bands.',
    forWho: 'Training at home or a hotel gym with little equipment.',
    howItWorks: [
      'Three rotating home days.',
      'Swap freely to whatever gear you have.',
    ],
    progression: ['Add reps, then slower eccentrics, then load.'],
  },
};

const LEVEL_EN: Record<string, string> = {
  principiante: 'beginner',
  intermedio: 'intermediate',
  avanzado: 'advanced',
};

export function levelLabel(level: string): string {
  if (getLang() !== 'en') return level;
  return LEVEL_EN[level] || level;
}

const TIP_EN: Record<string, string> = {
  Barbell_Full_Squat: 'Feet shoulder-width, chest up. Sit back like onto a chair.',
  'Barbell_Bench_Press_-_Medium_Grip': 'Scapulae pinched, feet planted. Bar to chest under control.',
  'One-Arm_Dumbbell_Row': 'Elbow close to the body. Pull toward the hip, not the shoulder.',
  Dumbbell_Shoulder_Press: 'Don’t arch the low back. Press up without clashing the bells.',
  Plank: 'Glutes tight, eyes down. If hips sag, stop and restart.',
  Elliptical_Trainer: 'Conversational pace. Not HIIT — burn without frying yourself.',
  Romanian_Deadlift: 'Hip hinge: push hips back, bar close to legs. Neutral spine.',
  Pullups: 'AMRAP = as many clean reps as you can. Better 5 clean than 10 kipping.',
  'Barbell_Incline_Bench_Press_-_Medium_Grip': 'Bench ~30–45°. Same logic as flat bench.',
  Face_Pull: 'Pull to the face, elbows high. Great for healthy shoulders.',
  Cable_Crunch: 'Curl the torso — don’t just yank with the arms.',
  Walking_Treadmill: 'Incline 5–10%, steady stride. No running.',
  Leg_Press: 'Don’t slam the knees lockout. Comfortable range, low back down.',
  Seated_Cable_Rows: 'Chest up, pull handle to abs. No torso swinging.',
  Pushups: 'Knees down if needed. Body in a straight line.',
  Bodyweight_Walking_Lunge: 'Long step, back knee near floor. Tall torso.',
  Mountain_Climbers: 'Stable hips. Steady rhythm, not a chaotic sprint.',
  Bent_Over_Barbell_Row: 'Torso steady ~45°. Pull bar to the navel.',
  Dumbbell_Flyes: 'Soft elbows. Don’t go deeper than comfortable.',
  Barbell_Hip_Thrust: 'Chin tucked, drive through heels. Squeeze glutes at top.',
  Barbell_Deadlift: 'Bar close to legs. Push the floor — don’t yank with your back.',
  Side_Lateral_Raise: 'Light weights. Soft elbows, pour-from-a-pitcher motion.',
  Barbell_Curl: 'Elbows pinned. Curl without swinging the torso.',
  Triceps_Pushdown: 'Elbows glued to ribs. Push down, don’t shrug.',
  Lying_Leg_Curls: 'Hips glued to the pad. Curl with hamstrings, not lower back.',
  Standing_Calf_Raises: 'Full stretch at bottom, pause at top. No bouncing.',
  Front_Barbell_Squat: 'Elbows high, torso upright. Sit between the heels.',
  Farmers_Walk: 'Tall posture, short steps. Crush the handles.',
  Rope_Jumping: 'Soft landings. Wrist turns the rope, not the shoulders.',
  Hyperextensions_Back_Extensions: 'Hinge at the hips. Don’t hyperextend the neck.',
  Barbell_Glute_Bridge: 'Drive through heels, squeeze glutes at the top. Chin tucked.',
  Barbell_Lunge: 'Long step, torso tall. Front knee tracks over the foot.',
  Barbell_Shoulder_Press: 'Press up without leaning back. Soft lockout at the top.',
  Cable_Russian_Twists: 'Rotate from the torso; hips stay quiet.',
  'Close-Grip_Front_Lat_Pulldown': 'Chest up, pull to upper chest. Control the return.',
  'Dips_-_Triceps_Version': 'Torso nearly upright. Stop if shoulders complain.',
  Dumbbell_Alternate_Bicep_Curl: 'Alternate arms. Elbows quiet — no swing.',
  Freehand_Jump_Squat: 'Soft landing. Skip the jump if knees protest.',
};

const NOTE_EN: Record<string, string> = {
  'Zona 2 · podés hablar en frases': 'Zone 2 · conversational pace',
  'Asistidas o jalón si hace falta': 'Use assistance or a pulldown if needed',
  'Caminata con inclinación': 'Incline walk',
  'Mochila si no hay mancuerna': 'Use a backpack if you have no dumbbell',
  'Mancuernas o bandas': 'Dumbbells or bands',
  'Barra de dominadas bien fijada': 'Use a secure pull-up bar',
  'Sin cable: peso en manos': 'Without a cable, hold a weight',
  'O trote en sitio': 'Or jog in place',
};

const WARMUP_EN = [
  '2–3 min bike, elliptical or treadmill (light sweat).',
  'Arm and shoulder circles × 10.',
  'Bodyweight squats × 15.',
  '1 easy set of the first lift (very light).',
];

const COOLDOWN_EN = [
  '2–3 min easy walk.',
  'Stretch chest, lats and hip flexors 20–30 s per side.',
  'Water and, if you can, a protein meal in the next few hours.',
];

const GUIDE_EN: Record<string, { title: string; body: string[]; steps?: string[] }> = {
  'que-es': {
    title: 'What RUTA is',
    body: [
      'RUTA is your phone coach: what to do today, how to do each move, and how long to rest. No improvising on the gym floor.',
      'Main goal: lose fat without losing muscle — lift + easy cardio, eat a bit under maintenance.',
    ],
  },
  plan: {
    title: 'The full plan (bird’s eye)',
    body: [
      '1) Pick a program in Me (start with Full body 3×).',
      '2) Train the days the program says. RUTA rotates the “day” each time you finish.',
      '3) Each session: warm-up → working sets → cardio if scheduled → cool-down.',
      '4) Log the weight you used. Next time match or nudge it up.',
      '5) Outside the gym: sleep 7–8 h and keep the deficit most days.',
    ],
  },
  deficit: {
    title: 'Fat loss: the rule that rules',
    body: [
      'The gym alone doesn’t “burn” fat. You need a calorie deficit: eat a bit less than you expend.',
      'Realistic target: 0.25–0.5% of body weight per week.',
      'Protein ~1.6–2.2 g/kg helps keep muscle in a deficit.',
      'Steps / NEAT: 7–10k steps helps a lot without wrecking recovery.',
    ],
    steps: [
      'Weigh once a week (same day, fasted).',
      'If nothing drops in 2 weeks → cut ~200 kcal/day or add walks.',
      'If you’re wrecked or skipping gym → bump food a week.',
    ],
  },
  sesion: {
    title: 'What a session looks like',
    body: ['In Today you see one big exercise at a time — photo, steps and sets — so you don’t get lost.'],
    steps: [
      'Warm-up (5–8 min): mark it when done.',
      'Exercise 1: read How-to, pick a weight that hits the rep range with 1–2 reps in reserve.',
      'Finish each set and tap ✓. Rest starts on its own.',
      'When all sets are done → Next exercise.',
      'At the end: Save session (stores progress on this phone).',
    ],
  },
  peso: {
    title: 'How to pick the weight',
    body: [
      'First time on a lift: start light. Better short than injured.',
      'A good weight lets you finish every set in the range (e.g. 8–10) with 1–3 reps left (RIR).',
      'If the last set feels easy → next time add 2.5–5 kg (or the machine’s smallest jump).',
      'If you miss the bottom of the range → drop the weight.',
    ],
  },
  descanso: {
    title: 'Rest and technique',
    body: [
      'RUTA rests are sized for strength/hypertrophy in a deficit: 60–150 s depending on the lift.',
      'Don’t rush the bar. Control the lower (1–3 s). Breathe out on the effort.',
      'Sharp joint pain = stop. Working muscle burn = normal. When unsure, pick the safer variant or Swap.',
    ],
  },
  semana: {
    title: 'Rest between days',
    body: [
      'Full body 3×: Mon–Wed–Fri (or any pattern with a free day between).',
      'Upper/Lower 4×: e.g. Mon–Tue–Thu–Fri.',
      'PPL 6×: only if you sleep and recover well; otherwise drop to 4–5 days.',
      'Off day: walk, sleep — no punishment cardio required.',
    ],
  },
  progreso: {
    title: 'Progression (how to improve)',
    body: [
      'Log kg × reps every session. That’s your notebook.',
      'Priority: add reps inside the range first; then add weight.',
      'Every 6–8 weeks you can run an easier week (deload: −20–30% load) if you’re very fatigued.',
    ],
  },
};

function cloneProgram(p: Program): Program {
  return {
    ...p,
    howItWorks: [...p.howItWorks],
    progression: [...p.progression],
    days: p.days.map((d) => ({
      ...d,
      warmup: [...d.warmup],
      cooldown: [...d.cooldown],
      slots: d.slots.map((s) => ({ ...s })),
    })),
  };
}

export function localizedProgram(id?: string): Program {
  const base = cloneProgram(programById(id || PROGRAMS[0].id));
  if (getLang() !== 'en') return base;
  const en = PROG_EN[base.id];
  if (en) {
    if (base.id === 'home') base.name = 'Home / minimal equipment';
    base.blurb = en.blurb;
    base.forWho = en.forWho;
    base.howItWorks = en.howItWorks;
    base.progression = en.progression;
  }
  base.days = base.days.map((d) => localizeDay(base.id, d));
  return base;
}

export function localizeDay(programId: string, day: DayPlan): DayPlan {
  if (getLang() !== 'en') return day;
  const key = `${programId}:${day.id}`;
  const en = DAY_EN[key];
  return {
    ...day,
    label: en?.label || day.label.replace(/^Día /, 'Day '),
    focus: en?.focus || day.focus,
    goal: en?.goal || day.goal,
    warmup: WARMUP_EN,
    cooldown: COOLDOWN_EN,
    slots: day.slots.map((s) => localizeSlot(s)),
  };
}

export function localizeSlot(slot: Slot): Slot {
  if (getLang() !== 'en') return slot;
  return {
    ...slot,
    tip: TIP_EN[slot.exerciseId] || slot.tip,
    note: slot.note ? NOTE_EN[slot.note] ?? slot.note : undefined,
    reps: slot.reps.replace('/pierna', '/leg').replace('/lado', '/side').replace(' pasos', ' steps'),
  };
}

export function localizedGuide(): GuideSection[] {
  if (getLang() !== 'en') return GUIDE;
  return GUIDE.map((g) => {
    const en = GUIDE_EN[g.id];
    if (!en) return g;
    return { ...g, title: en.title, body: en.body, steps: en.steps || g.steps };
  });
}

export function localizedPrograms(): Program[] {
  return PROGRAMS.map((p) => localizedProgram(p.id));
}
