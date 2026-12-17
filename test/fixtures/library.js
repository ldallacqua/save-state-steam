// Fictional games and IDs. Keep this fixture independent of Steam and user data.
// minutes, released, metacritic and installed feed the CSV export; the other games leave them blank.
// private: marked as private in Steam (Manage → Mark as Private).
const apps = {
  900001: { name: 'Antenna Valley', cd: [] },
  900002: { name: 'Ash and Aurora', cd: [], private: true },
  900003: { name: 'Blackwater Echo', cd: [], minutes: 754, released: '2021-03-09', metacritic: 84, installed: true },
  900004: { name: 'Copper Relay', cd: [] },
  900005: { name: 'Drift Station', cd: [], minutes: 0, released: '2023-10-02', installed: false },
  900006: { name: 'Field Notes', cd: [] },
  900007: { name: 'Glass Orbit', cd: [1] },
  900008: { name: 'Hollow Meridian', cd: [] },
  900009: { name: 'Juniper Route', cd: [] },
  900010: { name: 'Lunar Post', cd: [3] },
  900011: { name: 'Paper Signals', cd: [] },
  900012: { name: 'Quiet Engine', cd: [4], private: true },
  900013: { name: 'Southbound Signal', cd: [] },
  900014: { name: 'Tidal Archive', cd: [], minutes: 2470, installed: false },
  900015: { name: 'Umber Line', cd: [] },
  900016: { name: 'Violet Moraine', cd: [] },
  900017: { name: 'Winter Circuit', cd: [] },
  900018: { name: 'Xenon Harbor', cd: [] },
};

const collections = [
  { id: 'test-playing', name: 'PLAYING', added: [900003, 900011] },
  { id: 'test-on-hold', name: 'ON HOLD', added: [900008] },
  { id: 'test-up-next', name: 'UP NEXT', added: [900018] },
  { id: 'test-backlog', name: 'BACKLOG', added: [900005, 900007, 900010] },
  { id: 'test-maybe', name: 'MAYBE', added: [900002] },
  { id: 'test-to-replay', name: 'TO REPLAY', added: [900013] },
  { id: 'test-played', name: 'PLAYED', added: [900006] },
  { id: 'test-completed', name: 'COMPLETED', added: [900014, 900017] },
  { id: 'test-retired', name: 'RETIRED', added: [900016] },
  { id: 'test-dropped', name: 'DROPPED', added: [900009] },
  { id: 'test-ignored', name: 'IGNORED', added: [900012] },
  { id: 'favorite', name: 'Favoritos', added: [900014] },
  { id: 'hidden', name: 'Ocultos', added: [900015] },
];

module.exports = { apps, collections };
