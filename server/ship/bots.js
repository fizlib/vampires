'use strict';

// Simple test sailors: random but legal choices, no network calls. They exist for automated
// tests and for trying the game alone (the host UI shows "add test sailor" only with ?dev=1).
// Every bot action goes through the same public engine methods as human players.

const { isVampireRole } = require('./roles');

const pick = (arr) => (arr.length ? arr[Math.floor(Math.random() * arr.length)] : null);
const between = (a, b) => a + Math.random() * (b - a);

const PRISONER_LINES = [
  'Aš nekaltas, prisiekiu!',
  'Ką aš padariau? Aš tik paprastas jūreivis.',
  'Paleiskite mane, aš nieko nežinau.',
  'Jūs suėmėte ne tą žmogų!',
];
const JAILOR_LINES = [
  'Kas tu iš tikrųjų esi? Sakyk tiesą.',
  'Ką veikei praėjusią naktį?',
  'Turi vieną progą mane įtikinti.',
];

class BotDriver {
  bots(game) { return game.players.filter((p) => p.isBot && p.alive); }

  onPhase(game) {
    const bots = this.bots(game);
    if (game.state === 'NIGHT') bots.forEach((b, i) => game.later(between(2500, 7000) + i * 300, () => this.night(game, b)));
    if (game.state === 'DAY_VOTE') bots.forEach((b, i) => game.later(between(2500, 6000) + i * 400, () => this.vote(game, b)));
  }

  night(game, bot) {
    if (!bot.alive || (game.jail && game.jail.prisonerId === bot.id)) return;
    const others = game.living.filter((p) => p.id !== bot.id);
    const nonVamps = others.filter((p) => !isVampireRole(p.role));
    switch (bot.role) {
      case 'Investigator': game.nightAction(bot.id, { type: 'INVESTIGATE', targetId: pick(others)?.id }); break;
      case 'Lookout': game.nightAction(bot.id, { type: 'LOOKOUT', targetId: pick(others)?.id }); break;
      case 'Doctor':
        if (game.isEvenNight && bot.healsRemaining > 0) {
          const t = Math.random() < 0.2 ? bot : pick(others);
          game.nightAction(bot.id, { type: 'HEAL', targetId: t?.id });
        }
        break;
      case 'Jailor':
        if (Math.random() < 0.6 && others.length) game.nightAction(bot.id, { type: 'JAIL', targetId: pick(others).id });
        break;
      case 'Vampire Framer':
        if (nonVamps.length) game.nightAction(bot.id, { type: 'FRAME', targetId: pick(nonVamps).id });
        this.bite(game, bot);
        break;
      case 'Vampire':
        this.bite(game, bot);
        break;
      default:
        break;
    }
  }

  bite(game, bot) {
    if (!game.canBite) return;
    const nonVamps = game.living.filter((p) => !isVampireRole(p.role) && p.id !== bot.id);
    // Follow a fellow vampire's choice most of the time so the pack agrees.
    const existing = Object.values(game.nightActions).find((a) => a.type === 'BITE');
    const target = existing && Math.random() < 0.75 ? game.player(existing.targetId) : pick(nonVamps);
    if (target) game.nightAction(bot.id, { type: 'BITE', targetId: target.id });
  }

  onJail(game) {
    const jailor = game.player(game.jail.jailorId);
    const prisoner = game.player(game.jail.prisonerId);
    if (jailor.isBot) {
      game.later(between(2000, 4000), () => this.jailSay(game, jailor));
      const left = game.phaseEndsAt ? game.phaseEndsAt - game.clock.now() : 20000;
      game.later(Math.max(3000, left - 6000), () => {
        if (game.jail && game.jail.jailorId === jailor.id && Math.random() < 0.15) game.nightAction(jailor.id, { type: 'EXECUTE' });
      });
    } else if (prisoner.isBot) {
      game.later(between(2500, 5000), () => this.jailSay(game, prisoner));
    }
  }

  onJailChat(game, msg) {
    if (!game.jail || game.jail.chat.length > 12) return;
    const other = game.player(msg.from === 'jailor' ? game.jail.prisonerId : game.jail.jailorId);
    if (other && other.isBot && other.alive) game.later(between(1500, 3500), () => this.jailSay(game, other));
  }

  jailSay(game, bot) {
    if (!game.jail) return;
    const asJailor = game.jail.jailorId === bot.id;
    game.jailChatMessage(bot.id, pick(asJailor ? JAILOR_LINES : PRISONER_LINES));
  }

  vote(game, bot) {
    if (!bot.alive) return;
    const others = game.living.filter((p) => p.id !== bot.id);
    const candidates = isVampireRole(bot.role) ? others.filter((p) => !isVampireRole(p.role)) : others;
    if (!candidates.length || Math.random() < 0.2) return; // sometimes abstain
    const counts = game.voteCounts();
    const leader = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
    const leaderOk = leader && candidates.some((c) => c.id === leader[0]);
    const target = leaderOk && Math.random() < 0.55 ? game.player(leader[0]) : pick(candidates);
    game.vote(bot.id, target.id);
  }

  onChat() {}
}

const BOT_NAMES = [
  'Bocmanas Jonas', 'Virėjas Petras', 'Jungas Tomas', 'Senis Kazys', 'Navigatorė Rasa',
  'Burininkas Algis', 'Dailidė Vytas', 'Jūreivė Eglė', 'Šturmanas Darius', 'Jungas Lukas',
  'Kanonierius Mindaugas', 'Jūreivė Aušra', 'Daktaras Romas', 'Matrosas Giedrius', 'Jūreivė Dalia',
  'Švyturininkė Ona', 'Inkaras Antanas', 'Vėtrungė Ieva', 'Valtininkas Stasys', 'Žvejė Rūta',
];

function botName(existingNames) {
  const taken = new Set(existingNames.map((n) => n.toLowerCase()));
  const free = BOT_NAMES.filter((n) => !taken.has(n.toLowerCase()));
  if (free.length) return pick(free);
  for (let i = 2; ; i++) if (!taken.has(`jūreivis ${i}`)) return `Jūreivis ${i}`;
}

module.exports = { BotDriver, botName };
