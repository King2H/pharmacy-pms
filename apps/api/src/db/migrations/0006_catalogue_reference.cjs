/**
 * Catalogue reference data (#37, FR-PRD-2): the lists product attributes are chosen from.
 *
 * - Seven tables of one shape (code, English and Amharic names, active flag), so products (#38) reference each
 *   with a plain foreign key.
 * - A code is fixed once created; entries are deactivated, never deleted (the API's role has no DELETE).
 * - Seeded with common values, in both languages. The Amharic names need review by a pharmacist.
 *   Manufacturers start empty: each pharmacy adds its own suppliers' manufacturers.
 */

// The tables, their code rule, and the seed: [code, English, Amharic].
const LISTS = {
  dosage_form: {
    code: '^[a-z][a-z0-9_]{1,39}$',
    seed: [
      ['tablet', 'Tablet', 'ኪኒን'],
      ['film_coated_tablet', 'Film-coated tablet', 'የተሸፈነ ኪኒን'],
      ['chewable_tablet', 'Chewable tablet', 'የሚታኘክ ኪኒን'],
      ['effervescent_tablet', 'Effervescent tablet', 'በውሃ የሚሟሟ ኪኒን'],
      ['capsule', 'Capsule', 'ካፕሱል'],
      ['syrup', 'Syrup', 'ሽሮፕ'],
      ['suspension', 'Suspension', 'ሰስፔንሽን'],
      ['oral_solution', 'Oral solution', 'የሚጠጣ ፈሳሽ'],
      ['oral_drops', 'Oral drops', 'የሚጠጣ ጠብታ'],
      ['powder_for_suspension', 'Powder for suspension', 'ለሰስፔንሽን የሚዘጋጅ ዱቄት'],
      ['sachet', 'Sachet', 'ሳሼ'],
      ['injection', 'Injection', 'መርፌ'],
      ['infusion', 'Infusion (IV fluid)', 'ግሉኮስ/የደም ሥር ፈሳሽ'],
      ['cream', 'Cream', 'ክሬም'],
      ['ointment', 'Ointment', 'ቅባት'],
      ['gel', 'Gel', 'ጄል'],
      ['lotion', 'Lotion', 'ሎሽን'],
      ['eye_drops', 'Eye drops', 'የዓይን ጠብታ'],
      ['ear_drops', 'Ear drops', 'የጆሮ ጠብታ'],
      ['nasal_spray', 'Nasal spray', 'የአፍንጫ ስፕሬይ'],
      ['inhaler', 'Inhaler', 'የሚሳብ መድኃኒት (ኢንሄለር)'],
      ['suppository', 'Suppository', 'በፊንጢጣ የሚገባ መድኃኒት'],
      ['pessary', 'Pessary', 'በብልት የሚገባ መድኃኒት'],
      ['patch', 'Patch', 'የቆዳ ላይ ፕላስተር'],
      ['lozenge', 'Lozenge', 'የሚመጠጥ ከረሜላ'],
      ['device', 'Device', 'የሕክምና መሣሪያ'],
    ],
  },
  administration_route: {
    code: '^[a-z][a-z0-9_]{1,39}$',
    seed: [
      ['oral', 'Oral', 'በአፍ'],
      ['sublingual', 'Sublingual', 'ከምላስ ሥር'],
      ['topical', 'Topical (skin)', 'በቆዳ ላይ'],
      ['intravenous', 'Intravenous (IV)', 'በደም ሥር'],
      ['intramuscular', 'Intramuscular (IM)', 'በጡንቻ'],
      ['subcutaneous', 'Subcutaneous (SC)', 'ከቆዳ ሥር'],
      ['inhalation', 'Inhalation', 'በመሳብ'],
      ['nasal', 'Nasal', 'በአፍንጫ'],
      ['ophthalmic', 'Eye', 'በዓይን'],
      ['otic', 'Ear', 'በጆሮ'],
      ['rectal', 'Rectal', 'በፊንጢጣ'],
      ['vaginal', 'Vaginal', 'በብልት'],
    ],
  },
  product_category: {
    code: '^[a-z][a-z0-9_]{1,39}$',
    seed: [
      ['medicine', 'Medicine', 'መድኃኒት'],
      ['medical_supply', 'Medical supply', 'የሕክምና ቁሳቁስ'],
      ['medical_device', 'Medical device', 'የሕክምና መሣሪያ'],
      ['nutrition', 'Nutrition and supplements', 'ሥነ-ምግብ እና ተጨማሪ ምግቦች'],
      ['cosmetic', 'Cosmetics and personal care', 'የውበት እና የግል ንጽሕና ውጤቶች'],
      ['baby_care', 'Baby care', 'የሕፃናት እንክብካቤ'],
      ['other', 'Other', 'ሌላ'],
    ],
  },
  // ATC anatomical main groups (WHO), coded by their letter.
  therapeutic_class: {
    code: '^[A-Z][A-Z0-9]{0,6}$',
    seed: [
      ['A', 'Alimentary tract and metabolism', 'የምግብ መፈጨት ሥርዓት እና ሜታቦሊዝም'],
      ['B', 'Blood and blood-forming organs', 'ደም እና ደም የሚያመርቱ አካላት'],
      ['C', 'Cardiovascular system', 'የልብ እና የደም ዝውውር ሥርዓት'],
      ['D', 'Dermatologicals', 'የቆዳ መድኃኒቶች'],
      ['G', 'Genito-urinary system and sex hormones', 'የሽንት እና የመራቢያ ሥርዓት፣ የጾታ ሆርሞኖች'],
      ['H', 'Systemic hormonal preparations', 'የሆርሞን መድኃኒቶች'],
      ['J', 'Anti-infectives for systemic use', 'የኢንፌክሽን መከላከያ መድኃኒቶች'],
      ['L', 'Antineoplastic and immunomodulating agents', 'የካንሰር እና የበሽታ መከላከያ ሥርዓት መድኃኒቶች'],
      ['M', 'Musculo-skeletal system', 'የጡንቻ እና የአጥንት ሥርዓት'],
      ['N', 'Nervous system', 'የነርቭ ሥርዓት'],
      ['P', 'Antiparasitic products, insecticides and repellents', 'የጥገኛ ተሕዋስያን መድኃኒቶች'],
      ['R', 'Respiratory system', 'የመተንፈሻ ሥርዓት'],
      ['S', 'Sensory organs', 'የስሜት ሕዋሳት'],
      ['V', 'Various', 'ልዩ ልዩ'],
    ],
  },
  manufacturer: {
    code: '^[a-z][a-z0-9_]{1,39}$',
    seed: [],
  },
  // ISO 3166-1 alpha-2 codes: the countries most medicines in Ethiopia come from. Add others as needed.
  country: {
    code: '^[A-Z]{2}$',
    seed: [
      ['ET', 'Ethiopia', 'ኢትዮጵያ'],
      ['IN', 'India', 'ሕንድ'],
      ['CN', 'China', 'ቻይና'],
      ['KE', 'Kenya', 'ኬንያ'],
      ['EG', 'Egypt', 'ግብፅ'],
      ['ZA', 'South Africa', 'ደቡብ አፍሪካ'],
      ['PK', 'Pakistan', 'ፓኪስታን'],
      ['BD', 'Bangladesh', 'ባንግላዲሽ'],
      ['TR', 'Turkey', 'ቱርክ'],
      ['JO', 'Jordan', 'ዮርዳኖስ'],
      ['AE', 'United Arab Emirates', 'የተባበሩት አረብ ኤምሬትስ'],
      ['DE', 'Germany', 'ጀርመን'],
      ['FR', 'France', 'ፈረንሳይ'],
      ['GB', 'United Kingdom', 'ዩናይትድ ኪንግደም'],
      ['IT', 'Italy', 'ጣሊያን'],
      ['ES', 'Spain', 'ስፔን'],
      ['CH', 'Switzerland', 'ስዊዘርላንድ'],
      ['BE', 'Belgium', 'ቤልጅየም'],
      ['NL', 'Netherlands', 'ኔዘርላንድስ'],
      ['US', 'United States', 'አሜሪካ'],
      ['KR', 'South Korea', 'ደቡብ ኮሪያ'],
      ['JP', 'Japan', 'ጃፓን'],
    ],
  },
  storage_condition: {
    code: '^[a-z][a-z0-9_]{1,39}$',
    seed: [
      ['below_25c', 'Store below 25 °C', 'ከ25 °ሴ በታች ያስቀምጡ'],
      ['below_30c', 'Store below 30 °C', 'ከ30 °ሴ በታች ያስቀምጡ'],
      ['refrigerated', 'Refrigerate (2–8 °C)', 'በማቀዝቀዣ (2–8 °ሴ)'],
      ['frozen', 'Frozen (below −15 °C)', 'በበረዶ (ከ−15 °ሴ በታች)'],
      ['protect_from_light', 'Protect from light', 'ከብርሃን ይጠብቁ'],
      ['dry_place', 'Keep in a dry place', 'ደረቅ ቦታ ያስቀምጡ'],
    ],
  },
};

const quote = (text) => `'${String(text).replace(/'/g, "''")}'`;

exports.seed = LISTS;

exports.up = (pgm) => {
  for (const [table, { code }] of Object.entries(LISTS)) {
    pgm.sql(`
      CREATE TABLE ${table} (
        id uuid PRIMARY KEY DEFAULT uuidv7(),
        code text NOT NULL UNIQUE CHECK (code ~ ${quote(code)}),
        name_en text NOT NULL CHECK (btrim(name_en) <> '' AND length(name_en) <= 120),
        name_am text NOT NULL CHECK (btrim(name_am) <> '' AND length(name_am) <= 120),
        is_active boolean NOT NULL DEFAULT true,
        created_by uuid REFERENCES app_user (id),
        updated_by uuid REFERENCES app_user (id),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TRIGGER ${table}_updated_at BEFORE UPDATE ON ${table} FOR EACH ROW EXECUTE FUNCTION set_updated_at();
      REVOKE DELETE ON ${table} FROM pms_app;
    `);
    for (const [entryCode, nameEn, nameAm] of LISTS[table].seed) {
      pgm.sql(
        `INSERT INTO ${table} (code, name_en, name_am) VALUES (${quote(entryCode)}, ${quote(nameEn)}, ${quote(nameAm)})`,
      );
    }
  }
};

exports.down = false;
