// KI-Kassenbonerkennung mit Claude (Anthropic API): liest das Foto, normalisiert Bezeichnungen
// und ordnet Positionen direkt den vorhandenen Produkten des Haushalts zu.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import * as z from 'zod/v4';
import { UNIT_KEYS } from '../../shared/logic.js';

const Item = z.object({
  raw_text: z.string().describe('Exakter Text der Position auf dem Bon'),
  name: z.string().describe('Lesbarer, normalisierter deutscher Produktname inkl. Sorte, z. B. "H-Milch 1,5 %"'),
  generic_name: z.string().describe('Kurzer Gattungsname für die Inventarliste, z. B. "Milch", "Mineralwasser", "Kaffee"'),
  brand: z.string().nullable(),
  quantity: z.number().describe('Gekaufte Anzahl in der Einheit "unit" (z. B. 6 bei 6 Flaschen, 0.534 bei 0,534 kg)'),
  unit: z.enum(UNIT_KEYS),
  package_size: z.number().nullable().describe('Inhalt je Einheit, z. B. 1.5 bei 1,5 l'),
  package_unit: z.enum(['g', 'kg', 'ml', 'l']).nullable(),
  unit_price: z.number().nullable().describe('Preis je Einheit in EUR nach Rabatten'),
  total_price: z.number().nullable().describe('Gesamtpreis der Position in EUR nach Rabatten'),
  category: z.string().describe('Eine der vorgegebenen Kategorien'),
  kind: z.enum(['product', 'deposit', 'discount', 'other']).describe('deposit = Pfand/Leergut, discount = eigenständige Rabattzeile, other = keine Ware'),
  matched_product_id: z.string().nullable().describe('ID aus dem Produktkatalog des Haushalts, falls es eindeutig dasselbe Produkt ist, sonst null'),
  match_confidence: z.enum(['high', 'medium', 'low', 'none']),
});

const Receipt = z.object({
  is_receipt: z.boolean().describe('false, wenn das Bild keinen Kassenbon zeigt'),
  store_name: z.string().nullable().describe('Händler, z. B. "REWE", "Lidl", "dm"'),
  purchased_at: z.string().nullable().describe('Einkaufsdatum im Format JJJJ-MM-TT'),
  purchased_time: z.string().nullable().describe('Uhrzeit HH:MM'),
  total: z.number().nullable().describe('Zu zahlender Gesamtbetrag in EUR'),
  items: z.array(Item),
  notes: z.string().nullable().describe('Hinweise zu unleserlichen oder unsicheren Stellen'),
});

const SYSTEM = `Du liest Fotos deutscher Kassenbons für eine Haushalts-Inventar-App aus.
Regeln:
- Erfasse jede gekaufte Warenposition genau einmal. Mengenzeilen wie "2 Stk x 0,99" oder "0,534 kg x 2,99 EUR/kg" gehören zur Position darüber.
- Rabatt-/Preisvorteilszeilen ziehst du vom Preis der betroffenen Position ab und gibst sie nicht separat aus. Pfand und Leergut gibst du mit kind="deposit" aus.
- Zahlungs-, Steuer-, Summen- und Werbezeilen sind keine Positionen.
- Mehrfachpackungen wie "6X1,5L" Wasser: quantity=6, unit="Fl", package_size=1.5, package_unit="l".
- Gewichtsware: quantity in kg und unit="kg".
- Einheiten nur aus: ${UNIT_KEYS.join(', ')}. Verwende "Pck" für abgepackte Lebensmittel (Kaffee, Nudeln, Butter), "Fl" für Flaschen, "Stk" für Stückware.
- Ordne matched_product_id nur zu, wenn das Katalogprodukt dieselbe Ware bezeichnet (Sorte/Größe darf leicht abweichen, z. B. "MILCH 1,5% 1L" -> "Milch"). Im Zweifel null mit match_confidence "low" oder "none".
- Beträge als Zahlen in Euro (Punkt als Dezimaltrenner). Unleserliches nicht erfinden: lieber null.`;

const FALLBACK_MODELS = /^claude-(opus-5|opus-5-5|sonnet-5-5|fable-5)/;

export function aiAvailable(config) {
  return !!config.anthropicApiKey;
}

/**
 * @param {Buffer} jpeg  vorverarbeitetes Bild
 * @param {{categories: string[], catalog: {id,name,brand,unit}[]}} ctx
 */
export async function recognizeWithClaude(jpeg, ctx, config) {
  const client = new Anthropic({ apiKey: config.anthropicApiKey, baseURL: config.claudeBaseUrl, timeout: 120_000, maxRetries: 2 });
  const catalog = ctx.catalog.slice(0, 800).map((p) => `${p.id} | ${p.name}${p.brand ? ` | ${p.brand}` : ''} | ${p.unit}`).join('\n');
  const prompt = `Kategorien: ${ctx.categories.join(', ')}

Produktkatalog des Haushalts (ID | Name | Marke | Einheit):
${catalog || '(noch leer)'}

Lies den Kassenbon auf dem Foto aus.`;
  const params = {
    model: config.receiptModel,
    max_tokens: 16000,
    system: SYSTEM,
    output_config: { effort: config.receiptEffort, format: betaZodOutputFormat(Receipt) },
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.toString('base64') } },
        { type: 'text', text: prompt },
      ],
    }],
  };
  // Serverseitiger Ausweich-Mechanismus bei Ablehnungen (unterstützte Modelle)
  if (FALLBACK_MODELS.test(config.receiptModel)) {
    params.betas = ['server-side-fallback-2026-07-01'];
    params.fallbacks = 'default';
  }
  const msg = await client.beta.messages.parse(params);
  if (msg.stop_reason === 'refusal') throw new Error('Die KI hat die Auswertung abgelehnt.');
  if (msg.stop_reason === 'max_tokens') throw new Error('Der Bon ist zu lang für eine Auswertung.');
  const data = msg.parsed_output;
  if (!data) throw new Error('Die KI-Antwort konnte nicht gelesen werden.');
  return { ...data, usage: msg.usage, model: msg.model };
}

export { Anthropic };
