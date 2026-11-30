import { expect, test, type Page } from '@playwright/test';
import { Board } from './fixtures';

async function paste(page: Page, html: string, text: string) {
  await page.evaluate(
    ({ html, text }) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/html', html);
      clipboardData.setData('text/plain', text);
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    },
    { html, text },
  );
}

const mathml = '<math xmlns="http://www.w3.org/1998/Math/MathML"><mroot><mi>x</mi><mn>3</mn></mroot></math>';

test('вставляет дробь Word с индексами как формулу и отменяет её вставку', async ({ page }) => {
  const board = new Board(page);
  await board.open('/', 'select');
  await paste(
    page,
    `<p class="MsoNormal">
    <!--[if gte msEquation 12]><m:oMath><m:f><m:fPr><m:type m:val="bar"/></m:fPr>
    <m:num><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:num>
    <m:den><m:sSub><m:e><m:r><m:t>y</m:t></m:r></m:e><m:sub><m:r><m:t>1</m:t></m:r></m:sub></m:sSub></m:den>
    </m:f></m:oMath><![endif]-->
    <![if !msEquation]><img alt="x²/y₁"><![endif]>&nbsp;</p>`,
    'x²/y₁',
  );

  await expect
    .poll(() => board.elements())
    .toMatchObject([{ type: 'math', latex: '\\frac{{x}^{2}}{{y}_{1}}', math: '(x^(2))/(y_(1))' }]);
  const [formula] = await board.elements();
  expect(formula.mathml).toMatch(/<mfrac[\s>]/);
  expect((await board.state()).selection).toEqual([formula.id]);

  await page.keyboard.press('Control+z');
  await expect.poll(() => board.count()).toBe(0);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => board.count('math')).toBe(1);
});

test('переносит бином Ньютона из HTML Word со всеми символами и одной парой скобок у коэффициента', async ({
  page,
}) => {
  const board = new Board(page);
  await board.open('/', 'select');
  await paste(
    page,
    `<p class="MsoNormal"><!--[if gte msEquation 12]><m:oMath>
      <m:sSup><m:e><m:d><m:e><i><span><m:r>x</m:r><m:r>+</m:r><m:r>a</m:r></span></i></m:e></m:d></m:e>
        <m:sup><m:r><i>n</i></m:r></m:sup></m:sSup><i><span><m:r>=</m:r></span></i>
      <m:nary><m:naryPr><m:chr m:val="∑"/><m:limLoc m:val="undOvr"/></m:naryPr>
        <m:sub><span><m:r><i>k</i>=0</m:r></span></m:sub><m:sup><m:r><i>n</i></m:r></m:sup>
        <m:e><m:d><m:e><m:f><m:fPr><m:type m:val="noBar"/></m:fPr>
          <m:num><m:r><i>n</i></m:r></m:num><m:den><m:r><i>k</i></m:r></m:den>
        </m:f></m:e></m:d>
        <m:sSup><m:e><m:r><i>x</i></m:r></m:e><m:sup><m:r><i>k</i></m:r></m:sup></m:sSup>
        <m:sSup><m:e><m:r><i>a</i></m:r></m:e><m:sup><m:r><i>n</i>−<i>k</i></m:r></m:sup></m:sSup>
        </m:e></m:nary></m:oMath><![endif]-->
      <![if !msEquation]><span><!--[if gte vml 1]><v:imagedata src="word.png"/><![endif]-->
        <![if !vml]><img src="word.png"><![endif]></span><![endif]></p>`,
    '(x+a)^n=∑_(k=0)^n (n¦k)x^ka^(n-k)',
  );

  await expect
    .poll(() => board.elements())
    .toMatchObject([
      {
        type: 'math',
        latex:
          '{\\left(x+a\\right)}^{n}=\\sum \\limits_{k=0}^{n}{\\left(\\genfrac{}{}{0pt}{}{n}{k}\\right){x}^{k}{a}^{n-k}}',
      },
    ]);
  const [formula] = await board.elements();
  expect(formula.mathml).toMatch(/<munderover[\s>]/);
  expect(formula.mathml).toMatch(/<mfrac\b[^>]*linethickness="0pt"/);
});

test('вставляет MathML из текста и сохраняет смешанное выделение целиком', async ({ page }) => {
  const board = new Board(page);
  await board.open('/', 'select');
  await paste(page, '', `<?xml version="1.0"?>${mathml}`);
  await expect.poll(() => board.elements()).toMatchObject([{ type: 'math', latex: '\\sqrt[{3}]{x}' }]);

  await paste(page, `<p>Корень: ${mathml}</p>`, 'Корень: ∛x');
  await expect.poll(() => board.elements()).toMatchObject([{ type: 'math' }, { type: 'text', text: 'Корень: x3' }]);
});
