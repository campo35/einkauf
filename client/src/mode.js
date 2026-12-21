// Betriebsart der App: "handy" = ohne Server, alle Daten nur auf diesem Gerät (GitHub Pages);
// sonst Server-Betrieb mit Konten, Haushalt und Synchronisation.
export const HANDY = import.meta.env.MODE === 'handy';
