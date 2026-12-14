// All user-facing text (Lithuanian only). The server sends keys + params; they are rendered here.

export const ROLE = {
  Investigator: 'Šerifas',
  Lookout: 'Stebėtojas',
  Doctor: 'Gydytojas',
  Jailor: 'Kalėjimo prižiūrėtojas',
  Citizen: 'Miestietis',
  Vampire: 'Vampyras',
  'Vampire Framer': 'Vampyras klastotojas',
  Jester: 'Juokdarys',
};

export const ROLE_PLURAL = {
  Investigator: 'Šerifai',
  Lookout: 'Stebėtojai',
  Doctor: 'Gydytojai',
  Jailor: 'Kalėjimo prižiūrėtojai',
  Citizen: 'Miestiečiai',
  Vampire: 'Vampyrai',
  'Vampire Framer': 'Vampyrai klastotojai',
  Jester: 'Juokdariai',
};

export const ROLE_ORDER = ['Vampire', 'Vampire Framer', 'Investigator', 'Lookout', 'Doctor', 'Jailor', 'Jester', 'Citizen'];

export const ROLE_INFO = {
  Investigator: {
    team: 'good',
    ability: 'Kiekvieną naktį patikrink vieną įgulos narį ir sužinok jo vaidmenį. Vampyras klastotojas gali nekaltą parodyti kaip vampyrą.',
  },
  Lookout: {
    team: 'good',
    ability: 'Kiekvieną naktį stebėk vieną įgulos narį iš stiebo krepšio ir sužinok, kas jį aplankė.',
  },
  Doctor: {
    team: 'good',
    ability: 'Kas naktį saugok vieną žmogų nuo įkandimo (gali ir save). Turi 3 gydymus.',
  },
  Jailor: {
    team: 'good',
    ability: 'Naktį uždaryk vieną žmogų į laivo kalėjimą ir jį apklausk. Gali įvykdyti mirties bausmę, bet nubaudęs nekaltą, auštant mirsi iš sąžinės graužaties.',
  },
  Citizen: {
    team: 'good',
    ability: 'Ypatingų galių neturi. Klausyk, stebėk ir balsuok išmintingai.',
  },
  Vampire: {
    team: 'evil',
    ability: 'Kas antrą naktį su kitais vampyrais rinkitės, kam įkąsti. Įkąstasis tampa vampyru.',
  },
  'Vampire Framer': {
    team: 'evil',
    ability: 'Kas naktį pasirink žmogų. Šerifui jis atrodys kaip vampyras. Kas antrą naktį taip pat balsuoji, kam įkąsti.',
  },
  Jester: {
    team: 'neutral',
    ability: 'Naktinio veiksmo neturi. Elkis įtartinai ir priversk įgulą tave išmesti už borto.',
  },
};

export const TEAM = {
  good: { name: 'Įgula', goal: 'Surask ir išmesk už borto visus vampyrus.' },
  evil: { name: 'Vampyrai', goal: 'Paverskite pusę įgulos vampyrais.' },
  neutral: { name: 'Pats sau', goal: 'Laimi, jei įgula balsavimu išmes tave už borto.' },
};

export const PHASE = {
  LOBBY: 'Uoste',
  NIGHT: 'Naktis',
  DAY_DISCUSS: 'Diena · diskusija',
  DAY_VOTE: 'Saulėlydis · balsavimas',
  GAME_OVER: 'Kelionės pabaiga',
};

export const PHASE_HINT = {
  NIGHT: 'Įgula miega.',
  DAY_DISCUSS: 'Aptarkite, kas nutiko naktį. Kas meluoja?',
  DAY_VOTE: 'Balsuokite, ką išmesti už borto. Reikia bent pusės gyvųjų balsų.',
};

export const WINNER = {
  GOOD: { title: 'Įgula laimėjo!', text: 'Visi vampyrai išmesti už borto. Laivas saugiai plaukia namo.' },
  EVIL: { title: 'Vampyrai užvaldė laivą!', text: 'Vampyrų tapo tiek, kad įgula nebeturi jėgų pasipriešinti.' },
  JESTER: { title: 'Juokdarys laimėjo!', text: 'Įgula išmetė juokdarį už borto. Būtent to jis ir norėjo.' },
  HOST: { title: 'Kelionė nutraukta', text: 'Vedėjas užbaigė žaidimą.' },
};

export const romanNight = (n) => `${n}-oji naktis`;
export const dayLabel = (phase, n) => (phase === 'NIGHT' ? `${n}-oji naktis` : `${n}-oji diena`);

const list = (names) => (names && names.length ? names.join(', ') : 'nėra');
const withRole = (text, role) => (role ? `${text} Vaidmuo: ${ROLE[role] || role}.` : text);

// ---------------------------------------------------------------- public log
export function logText(entry) {
  const p = entry.params || {};
  switch (entry.key) {
    case 'night.start': return `Prasideda ${romanNight(p.round)}.`;
    case 'guilt': return withRole(`${p.name} nubaudė nekaltą ir mirė.`, p.role);
    case 'bite.blocked': return 'Vampyrams įkąsti nepavyko.';
    case 'bite.healed': return 'Vampyrai bandė įkąsti, bet gydytojas išgelbėjo auką.';
    case 'bite.turned': return 'Naktį kažkas tapo vampyru.';
    case 'executed': return withRole(`Laivo kalėjime įvykdyta mirties bausmė: ${p.name}.`, p.role);
    case 'ousted': return withRole(`Įgula išmetė už borto: ${p.name}.`, p.role);
    case 'vote.none': return 'Niekas nesurinko pakankamai balsų. Už borto niekas neišmestas.';
    case 'win.good': return 'Vampyrų neliko. Įgula laimėjo!';
    case 'win.evil': return 'Vampyrai užvaldė laivą!';
    case 'win.jester': return `Juokdarys (${p.name}) pasiekė savo ir laimėjo!`;
    case 'win.host': return 'Vedėjas užbaigė žaidimą.';
    case 'host.killed': return withRole(`Vedėjas pašalino iš žaidimo: ${p.name}.`, p.role);
    case 'host.revived': return `Vedėjas sugrąžino į žaidimą: ${p.name}.`;
    default: return entry.key;
  }
}

// ---------------------------------------------------------------- private journal
export function noteText(entry) {
  const p = entry.params || {};
  switch (entry.key) {
    case 'role.assigned': return `Tavo vaidmuo: ${ROLE[p.role] || p.role}.`;
    case 'vampire.allies': return `Kiti vampyrai šiame laive: ${list(p.names)}.`;
    case 'jail.jailor': return `Kalinys: ${p.name}. Apklausk ir nuspręsk, ar bausti.`;
    case 'jail.prisoner': return 'Tave uždarė į laivo kalėjimą! Šiąnakt tavo veiksmas atšauktas.';
    case 'execute.decided': return `Nusprendei įvykdyti mirties bausmę: ${p.name}.`;
    case 'execute.cancelled': return 'Bausmė atšaukta. Auštant kalinys bus paleistas.';
    case 'execute.prisoner': return 'Kalėjimo prižiūrėtojas nusprendė tave nubausti!';
    case 'execute.spared': return 'Kalėjimo prižiūrėtojas nusprendė tavęs pasigailėti.';
    case 'execute.innocent': return `Nubaudei nekaltą žmogų (${p.name})… Sąžinė tavęs nepaliks ramybėje.`;
    case 'execute.guilty': return `Teisingumas įvykdytas: kalinys (${p.name}) buvo kaltas.`;
    case 'jail.released': return 'Aušta. Tave paleido iš kalėjimo.';
    case 'bite.vote': return `${p.voter} siūlo įkąsti: ${p.name}.`;
    case 'bite.unvote': return `${p.voter} atšaukė savo balsą.`;
    case 'bite.jailedVote': return `Balsas atšauktas: ${p.name} kalėjime.`;
    case 'bite.tie': return 'Vampyrų balsai pasiskirstė po lygiai. Auka parinkta burtų keliu.';
    case 'bite.blockedJail': return `Auka (${p.name}) buvo kalėjime. Įkąsti nepavyko.`;
    case 'bite.blockedHeal': return `Gydytojas išgelbėjo auką (${p.name}).`;
    case 'bite.success': return `Įkandimas pavyko: ${p.name} dabar vienas iš jūsų.`;
    case 'turned': return `Tau įkando! Dabar tu vampyras. Senasis vaidmuo nebegalioja.${p.names && p.names.length ? ` Kiti vampyrai: ${list(p.names)}.` : ''}`;
    case 'heal.saved': return `Išgelbėjai: ${p.name}!`;
    case 'frame.done': return `Suklastojai įkalčius: ${p.name} šiąnakt šerifui atrodys kaip vampyras.`;
    case 'investigate.result': return `${p.name} vaidmuo: ${ROLE[p.role] || p.role}.`;
    case 'lookout.result': return `Pas stebimąjį buvo: ${list(p.names)}.`;
    case 'lookout.none': return 'Pas stebimąjį niekas neatėjo.';
    case 'host.killed': return 'Vedėjas tave pašalino iš žaidimo.';
    case 'host.revived': return 'Vedėjas tave sugrąžino į žaidimą!';
    case 'host.role': return `Vedėjas pakeitė tavo vaidmenį: ${ROLE[p.role] || p.role}.`;
    default: return entry.key;
  }
}

// ---------------------------------------------------------------- errors
const ERRORS = {
  offline: 'Nėra ryšio su serveriu. Jungiamasi iš naujo…',
  timeout: 'Serveris neatsakė. Bandyk dar kartą.',
  server_error: 'Serverio klaida. Bandyk dar kartą.',
  too_fast: 'Per greitai. Palauk akimirką.',
  voyage_not_found: 'Tokio žaidimo nėra. Patikrink kodą.',
  voyage_full: 'Šiame žaidime nebėra vietos.',
  server_full: 'Serveris perpildytas. Pabandyk vėliau.',
  name_short: 'Vardas turi būti bent 2 raidžių.',
  name_taken: 'Toks vardas jau užimtas. Pasirink kitą.',
  player_not_found: 'Tavęs šiame žaidime neberasta.',
  not_host: 'Tai gali atlikti tik vedėjas.',
  already_sailing: 'Žaidimas jau prasidėjo.',
  crew_too_small: 'Kai kuriuose laivuose per mažai įgulos (reikia bent 3).',
  ship_not_finished: 'Šiame laive žaidimas dar nesibaigė.',
  not_sailing: 'Žaidimas dar neprasidėjo.',
  no_crew: 'Dar niekas neprisijungė.',
  ship_full: 'Šis laivas pilnas.',
  too_many_ships: 'Daugiau laivų pridėti negalima.',
  last_ship: 'Turi likti bent vienas laivas.',
  in_game: 'Žaidėjas dabar žaidžia. Palauk, kol žaidimas baigsis.',
  not_night: 'Dabar ne naktis.',
  not_voting: 'Balsavimas dar neprasidėjo.',
  not_alive: 'Tu jau nebežaidi.',
  bad_target: 'Šio žmogaus pasirinkti negalima.',
  not_your_role: 'Tavo vaidmuo to daryti negali.',
  no_bite_tonight: 'Šiąnakt įkąsti negalima. Tik 2, 4, 6… naktį.',
  no_heals: 'Gydymų nebeliko.',
  jailed: 'Tu kalėjime. Šiąnakt nieko negali daryti.',
  already_jailed: 'Šiąnakt jau uždarei žmogų.',
  no_prisoner: 'Neturi kalinio.',
  chat_disabled: 'Pokalbiai išjungti.',
  chat_closed: 'Dabar kalbėtis negalima.',
  empty: 'Žinutė tuščia.',
  no_game: 'Žaidimas nerastas.',
  cannot_pause: 'Dabar sustabdyti negalima.',
  nothing_to_skip: 'Nėra ko praleisti.',
};

export const errorText = (code) => ERRORS[code] || 'Kažkas nepavyko.';

// ---------------------------------------------------------------- small helpers
export function plural(n, one, few, many) {
  const a = Math.abs(n) % 100;
  const b = Math.abs(n) % 10;
  if (b === 1 && a !== 11) return one;
  if (b >= 2 && b <= 9 && (a < 10 || a >= 20)) return few;
  return many;
}

export const people = (n) => `${n} ${plural(n, 'žmogus', 'žmonės', 'žmonių')}`;
export const sailors = (n) => `${n} ${plural(n, 'jūreivis', 'jūreiviai', 'jūreivių')}`;

export function clock(sec) {
  if (sec === null || sec === undefined) return '–:––';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function rolePlanText(plan) {
  return ROLE_ORDER.filter((r) => plan[r]).map((r) => `${plan[r]}× ${ROLE[r]}`).join(' · ');
}
