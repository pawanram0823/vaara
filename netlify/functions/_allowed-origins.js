// Single source of truth for which origins can call the Netlify functions
// below. Add a new domain here ONCE and every function picks it up —
// previously this array was copy-pasted into 5 separate files, and
// getvaara.com went live without anyone updating all 5, which is exactly
// what caused the "Couldn't check your account" Google Sign-In bug.
module.exports = ["https://vaaram.netlify.app", "https://getvaara.com"];
