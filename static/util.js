// Small things that several files need.

export const $ = id => document.getElementById(id);
export const wait = ms => new Promise(done => setTimeout(done, ms));
export const still = matchMedia("(prefers-reduced-motion: reduce)").matches;    // the person wants no animations
export const online = location.protocol === "https:" && !location.port;         // on a web host, not your own computer
export const coverOf = id => `/api/cover/${id}`;
