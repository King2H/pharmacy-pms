/**
 * Product search (#41, FR-POS-1, NFR-1: p95 ≤ 200 ms for 15,000 products).
 *
 * - `pms_search_key(text)`: the form text is searched in: NFC, lower case, single spaces, and the Ethiopic
 *   homophone series folded into one (ሐ ኀ → ሀ, ሠ → ሰ, ዐ → አ, ፀ → ጸ). `searchKey()` in packages/shared does
 *   the same for the query; a test checks they agree.
 * - `product_search`: one row per product with the key of everything a product is searched by (brand, internal
 *   code, EFDA number, generic, strength), under a trigram index, so a part of any word is found without
 *   scanning. It is an index, not data: triggers on product and generic keep it current, and nothing else
 *   writes it. Barcodes are matched exactly through their own unique index.
 */

const FROM = 'ሐሑሒሓሔሕሖኀኁኂኃኄኅኆሠሡሢሣሤሥሦዐዑዒዓዔዕዖፀፁፂፃፄፅፆ';
const TO = 'ሀሁሂሃሄህሆሀሁሂሃሄህሆሰሱሲሳሴስሶአኡኢኣኤእኦጸጹጺጻጼጽጾ';

exports.up = (pgm) => {
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS pg_trgm;

    CREATE FUNCTION pms_search_key(value text) RETURNS text
      LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
      RETURN btrim(regexp_replace(translate(lower(normalize(value, NFC)), '${FROM}', '${TO}'), '\\s+', ' ', 'g'));

    CREATE TABLE product_search (
      product_id uuid PRIMARY KEY REFERENCES product (id),
      search_text text NOT NULL
    );
    CREATE INDEX product_search_trgm_idx ON product_search USING gin (search_text gin_trgm_ops);
    REVOKE INSERT, UPDATE, DELETE ON product_search FROM pms_app;

    -- Everything a product is searched by, as one key. "500 mg" is also written "500mg", as people type it.
    CREATE FUNCTION product_search_text(p product) RETURNS text
      LANGUAGE sql STABLE
      RETURN pms_search_key(concat_ws(' ',
        p.brand_name, p.internal_code, p.efda_reg_no,
        (SELECT g.inn_name FROM generic g WHERE g.id = p.generic_id),
        trim_scale(p.strength_value)::text || ' ' || p.strength_unit,
        trim_scale(p.strength_value)::text || p.strength_unit,
        p.strength_text));

    -- Run as the owner: the API's user cannot write the index itself.
    CREATE FUNCTION product_search_refresh() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    BEGIN
      INSERT INTO product_search (product_id, search_text) VALUES (NEW.id, product_search_text(NEW))
        ON CONFLICT (product_id) DO UPDATE SET search_text = EXCLUDED.search_text;
      RETURN NULL;
    END $$;
    CREATE TRIGGER product_search_refresh AFTER INSERT OR UPDATE ON product
      FOR EACH ROW EXECUTE FUNCTION product_search_refresh();

    CREATE FUNCTION product_search_generic_renamed() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    BEGIN
      UPDATE product_search s SET search_text = product_search_text(p)
        FROM product p WHERE p.generic_id = NEW.id AND s.product_id = p.id;
      RETURN NULL;
    END $$;
    CREATE TRIGGER product_search_generic_renamed AFTER UPDATE OF inn_name ON generic
      FOR EACH ROW WHEN (OLD.inn_name IS DISTINCT FROM NEW.inn_name)
      EXECUTE FUNCTION product_search_generic_renamed();

    INSERT INTO product_search (product_id, search_text) SELECT p.id, product_search_text(p) FROM product p;
  `);
};

exports.down = false;
