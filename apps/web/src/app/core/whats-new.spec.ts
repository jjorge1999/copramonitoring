import { newsVersion, parseWhatsNew } from './whats-new';

const MD = `# What's new in Copra

Intro line.

## December 28, evening
- **Numbers always fit.** Big amounts stay on one line.
- A plain point.

## December 28
- **Tonnes.** Big weights show in tonnes.
`;

describe("What's new", () => {
  it('reads sections, bold leads and plain points', () => {
    const s = parseWhatsNew(MD);
    expect(s.map((x) => x.title)).toEqual(['December 28, evening', 'December 28']);
    expect(s[0]!.items).toEqual([
      { lead: 'Numbers always fit.', text: 'Big amounts stay on one line.' },
      { lead: '', text: 'A plain point.' },
    ]);
  });

  it('changes its version only when the newest section changes', () => {
    const a = newsVersion(parseWhatsNew(MD));
    expect(a).not.toBe('');
    expect(newsVersion(parseWhatsNew(MD.replace('Tonnes.', 'Tons.')))).toBe(a);
    expect(newsVersion(parseWhatsNew(MD.replace('Numbers always fit.', 'Numbers fit.')))).not.toBe(a);
  });
});
