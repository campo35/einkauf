// Handy-Modus: keine KI-Bonerkennung (sie bräuchte einen kostenpflichtigen API-Schlüssel).
// Bons werden mit der lokalen Texterkennung im Browser gelesen.
export const aiAvailable = () => false;
export async function recognizeWithClaude() { throw new Error('KI-Erkennung ist im Handy-Modus nicht verfügbar.'); }
