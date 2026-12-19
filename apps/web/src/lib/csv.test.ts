import { writeCsv } from './csv.js';

describe('writeCsv', () => {
  it('writes UTF-8 with a byte-order mark, quoting what needs it', () => {
    expect(
      writeCsv([
        ['Product', 'Net'],
        ['Panadol, 500 mg', '-45.00'],
        ['ፓናዶል "ታብሌት"', 3],
      ]),
    ).toBe('\uFEFFProduct,Net\r\n"Panadol, 500 mg",-45.00\r\n"ፓናዶል ""ታብሌት""",3\r\n');
  });

  it('keeps a cell from being read as a formula, but not a negative number', () => {
    expect(writeCsv([['=SUM(A1)', '@x', '-12.50']])).toBe("\uFEFF'=SUM(A1),'@x,-12.50\r\n");
  });
});
