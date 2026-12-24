/**
 * Late entry of paper sales (#164, revised review CA-18 §7.2, Phase 1 G28).
 *
 * While the server is down the counters sell on paper slips. Afterwards a user with `sales.late_entry` enters each
 * slip as a sale with its real time. It is an ordinary sale (stock, prices, tax, payments, the enterer's drawer,
 * numbering) plus:
 * - `sale.occurred_at`: when it really happened. Its business date is that day's, or the first open day after it
 *   when that day is already closed; `created_at` stays the time it was entered.
 * - `sale.paper_slip`: the slip's number as written. A slip is entered once per branch, compared without case or
 *   spacing (`paper_slip_key`), so the same paper can't be entered twice.
 * A late entry never dispenses a prescription (not yet covered, owner's decision of 2026-12-24).
 */

/** The permission this migration adds and the default roles it is granted to (the test reset reads it). */
const seed = {
  PERMISSIONS: [['sales.late_entry', 'Enter paper sales made while the server was down (late entry)']],
  GRANTS: { owner: ['sales.late_entry'], pharmacist: ['sales.late_entry'] },
};
exports.seed = seed;

exports.up = (pgm) => {
  for (const [code, description] of seed.PERMISSIONS) {
    pgm.sql(`INSERT INTO permission (code, description) VALUES ('${code}', '${description}')`);
  }
  for (const [role, codes] of Object.entries(seed.GRANTS)) {
    pgm.sql(`
      INSERT INTO role_permission (role_id, permission_code)
      SELECT r.id, p.code FROM role r, unnest(ARRAY[${codes.map((c) => `'${c}'`).join(', ')}]) AS p(code)
      WHERE r.code = '${role}'`);
  }

  pgm.sql(`
    CREATE FUNCTION paper_slip_key(slip text) RETURNS text
      LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
      RETURN upper(regexp_replace(slip, '\\s', '', 'g'));

    ALTER TABLE sale
      ADD COLUMN occurred_at timestamptz,
      ADD COLUMN paper_slip text CHECK (btrim(paper_slip) <> '' AND length(paper_slip) <= 40),
      ADD CONSTRAINT sale_late_entry CHECK ((occurred_at IS NULL) = (paper_slip IS NULL)),
      ADD CONSTRAINT sale_late_entry_past CHECK (occurred_at <= created_at),
      ADD CONSTRAINT sale_late_entry_no_prescription CHECK (occurred_at IS NULL OR prescription_id IS NULL);
    COMMENT ON COLUMN sale.occurred_at IS 'A late entry (#164): when the paper sale really happened. Null for a sale made at the counter.';
    COMMENT ON COLUMN sale.paper_slip IS 'A late entry (#164): the paper slip number, entered once per branch.';
    CREATE UNIQUE INDEX sale_paper_slip_idx ON sale (branch_id, paper_slip_key(paper_slip)) WHERE paper_slip IS NOT NULL;
  `);
};

exports.down = false;
