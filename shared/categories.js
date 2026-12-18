// Standardkategorien und eine einfache Stichwortzuordnung für frei eingegebene Produkte.
export const DEFAULT_CATEGORIES = [
  ['Obst & Gemüse', '🥦'],
  ['Brot & Backwaren', '🥖'],
  ['Milch & Käse', '🧀'],
  ['Fleisch & Fisch', '🥩'],
  ['Tiefkühl', '🧊'],
  ['Grundnahrungsmittel', '🍝'],
  ['Konserven & Fertiges', '🥫'],
  ['Frühstück', '🥣'],
  ['Süßes & Snacks', '🍫'],
  ['Getränke', '🥤'],
  ['Gewürze & Saucen', '🧂'],
  ['Drogerie & Hygiene', '🧴'],
  ['Haushalt & Reinigung', '🧽'],
  ['Baby & Kind', '🍼'],
  ['Tierbedarf', '🐾'],
  ['Sonstiges', '🛒'],
];

const KEYWORDS = {
  'Obst & Gemüse': 'apfel äpfel banane birne orange mandarine zitrone limette traube erdbeere himbeere heidelbeere kiwi mango ananas melone tomate gurke paprika zwiebel knoblauch kartoffel karotte möhre salat spinat brokkoli blumenkohl zucchini aubergine pilz champignon lauch porree sellerie radieschen avocado kohl kohlrabi ingwer petersilie basilikum schnittlauch obst gemüse rucola',
  'Brot & Backwaren': 'brot brötchen toast baguette semmel croissant brezel laugen kuchen zwieback knäcke ciabatta vollkorn',
  'Milch & Käse': 'milch käse joghurt jogurt quark sahne butter schmand frischkäse mozzarella gouda emmentaler parmesan feta skyr kefir buttermilch margarine ei eier creme',
  'Fleisch & Fisch': 'fleisch hähnchen huhn pute rind schwein hack hackfleisch wurst salami schinken speck lachs thunfisch fisch garnelen bratwurst würstchen aufschnitt filet steak',
  'Tiefkühl': 'tk tiefkühl pizza eis pommes fischstäbchen gefroren',
  'Grundnahrungsmittel': 'mehl zucker reis nudeln spaghetti penne fusilli linsen bohnen kichererbsen haferflocken grieß öl olivenöl essig salz hefe backpulver stärke couscous bulgur',
  'Konserven & Fertiges': 'dose konserve suppe ravioli eintopf fertig tomatenmark passierte mais erbsen sauerkraut',
  'Frühstück': 'müsli cornflakes marmelade konfitüre honig nutella nougat aufstrich',
  'Süßes & Snacks': 'schokolade chips kekse gummibärchen bonbon riegel nüsse cracker salzstangen popcorn praline',
  'Getränke': 'wasser mineralwasser sprudel saft cola limo limonade bier wein sekt kaffee tee kakao eistee schorle smoothie',
  'Gewürze & Saucen': 'pfeffer paprikapulver curry ketchup senf mayo mayonnaise sauce soße brühe gewürz oregano zimt sojasauce',
  'Drogerie & Hygiene': 'zahnpasta zahnbürste shampoo duschgel seife deo deodorant creme rasierer toilettenpapier klopapier taschentücher watte tampons binden windeln',
  'Haushalt & Reinigung': 'spülmittel waschmittel reiniger schwamm müllbeutel alufolie frischhaltefolie backpapier küchenrolle batterie glühbirne spülmaschinentabs weichspüler',
  'Baby & Kind': 'babynahrung brei feuchttücher schnuller',
  'Tierbedarf': 'katzenfutter hundefutter katzenstreu leckerli',
};

const INDEX = (() => {
  const out = [];
  for (const [cat, words] of Object.entries(KEYWORDS)) for (const w of words.split(' ')) out.push([w, cat]);
  return out.sort((a, b) => b[0].length - a[0].length);
})();

/** Liefert den Namen der vermuteten Kategorie oder null. */
export function guessCategoryName(name) {
  const n = String(name || '').toLowerCase();
  if (!n) return null;
  const words = n.split(/[^a-zäöüß]+/).filter(Boolean);
  for (const [w, cat] of INDEX) {
    if (words.includes(w)) return cat;
  }
  for (const [w, cat] of INDEX) {
    if (w.length >= 4 && n.includes(w)) return cat;
  }
  return null;
}
