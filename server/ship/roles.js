'use strict';

// Roles are identical to the original game. Keys stay in English (the AI bots and the
// client both rely on them); the client shows Lithuanian labels.
const ROLES = {
  Investigator: { alignment: 'good' },
  Lookout: { alignment: 'good' },
  Doctor: { alignment: 'good' },
  Jailor: { alignment: 'good' },
  Citizen: { alignment: 'good' },
  Vampire: { alignment: 'evil' },
  'Vampire Framer': { alignment: 'evil' },
  Jester: { alignment: 'neutral' },
};

const ROLE_KEYS = Object.keys(ROLES);
const CONFIGURABLE_ROLES = ['Investigator', 'Lookout', 'Doctor', 'Jailor', 'Vampire', 'Vampire Framer', 'Jester'];
const DOCTOR_HEALS = 3;

const alignmentOf = (role) => (ROLES[role] ? ROLES[role].alignment : 'good');
const isVampireRole = (role) => role === 'Vampire' || role === 'Vampire Framer';

function shuffle(array, rng = Math.random) {
  const a = array.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Same percentages as the original game, plus a Vampire Framer from 8 crew up so a lone
// vampire can't be found on night 1 and end the game at once. For very small crews the
// original could end up with more special roles than players (and sometimes no vampire at
// all); here roles are dropped in reverse priority so there is always exactly the right
// number and >= 1 vampire.
function autoComposition(total) {
  if (total <= 0) return {};
  const wanted = {
    Vampire: Math.max(1, Math.floor(total * 0.15)),
    'Vampire Framer': total >= 8 ? 1 : 0,
    Investigator: Math.max(1, Math.floor(total * 0.1)),
    Doctor: Math.max(1, Math.floor(total * 0.1)),
    Lookout: Math.max(1, Math.floor(total * 0.1)),
    Jester: 1,
    Jailor: total >= 6 ? 1 : 0,
  };
  const priority = ['Vampire', 'Vampire Framer', 'Investigator', 'Doctor', 'Lookout', 'Jester', 'Jailor'];
  const counts = {};
  let left = total;
  // First pass: one of each in priority order, then the extras.
  for (const role of priority) {
    if (left > 0 && wanted[role] > 0) { counts[role] = 1; left--; }
  }
  for (const role of priority) {
    const extra = Math.min(left, wanted[role] - (counts[role] || 0));
    if (extra > 0) { counts[role] = (counts[role] || 0) + extra; left -= extra; }
  }
  if (left > 0) counts.Citizen = left;
  return counts;
}

// Custom counts from the host, applied to one ship. Mirrors the original "smart exclusion":
// if there are more roles than crew, drop evil extras first (keeping 1 vampire), then the
// Jester, then good roles while keeping a good majority.
function customComposition(total, config, rng = Math.random) {
  let pool = [];
  for (const role of CONFIGURABLE_ROLES) {
    const n = Math.max(0, Math.min(20, parseInt(config[role], 10) || 0));
    for (let i = 0; i < n; i++) pool.push(role);
  }
  if (!pool.some(isVampireRole)) pool.unshift('Vampire');
  while (pool.length < total) pool.push('Citizen');

  if (pool.length > total) {
    let excess = pool.length - total;
    const drop = (predicate, keep) => {
      const candidates = shuffle(pool.filter(predicate), rng);
      const removable = Math.max(0, candidates.length - keep);
      const n = Math.min(excess, removable);
      const toDrop = candidates.slice(0, n);
      for (const role of toDrop) pool.splice(pool.indexOf(role), 1);
      excess -= n;
    };
    drop((r) => alignmentOf(r) === 'evil', 1);
    if (excess > 0) drop((r) => alignmentOf(r) === 'neutral', 0);
    if (excess > 0) drop((r) => alignmentOf(r) === 'good', Math.floor(total / 2) + 1);
    if (excess > 0) drop((r) => r !== 'Vampire', 1);
    if (excess > 0) pool = pool.slice(0, total);
  }
  const counts = {};
  for (const role of pool) counts[role] = (counts[role] || 0) + 1;
  return counts;
}

function composition(total, settings, rng) {
  if (settings.roleMode === 'custom' && settings.roleCounts) {
    return customComposition(total, settings.roleCounts, rng);
  }
  return autoComposition(total);
}

function countsToPool(counts) {
  const pool = [];
  for (const [role, n] of Object.entries(counts)) for (let i = 0; i < n; i++) pool.push(role);
  return pool;
}

module.exports = {
  ROLES,
  ROLE_KEYS,
  CONFIGURABLE_ROLES,
  DOCTOR_HEALS,
  alignmentOf,
  isVampireRole,
  shuffle,
  composition,
  countsToPool,
};
