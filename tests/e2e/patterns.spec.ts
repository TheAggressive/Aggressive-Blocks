import { test, expect } from '@playwright/test';
import { openPageEditor } from './helpers';

test('starter patterns are available to the inserter and parse as editable blocks', async ({
  page,
}) => {
  await openPageEditor(page);

  const patterns = await page.evaluate(async () => {
    type Pattern = { name: string; content: string; categories: string[] };
    type ParsedBlock = {
      name: string;
      isValid: boolean;
      innerBlocks: ParsedBlock[];
    };
    const patterns: Pattern[] = await window.wp.apiFetch({
      path: '/wp/v2/block-patterns/patterns',
    });
    const flatten = (blocks: ParsedBlock[]): ParsedBlock[] =>
      blocks.flatMap(block => [block, ...flatten(block.innerBlocks)]);

    return patterns
      .filter(pattern => pattern.name.startsWith('aggressive-blocks/'))
      .map(pattern => {
        const blocks: ParsedBlock[] = window.wp.blocks.parse(pattern.content);
        return {
          name: pattern.name,
          categories: pattern.categories,
          roots: blocks.map(block => block.name),
          invalid: flatten(blocks)
            .filter(block => !block.isValid || block.name === 'core/missing')
            .map(block => block.name),
        };
      });
  });

  expect(patterns).toEqual(
    expect.arrayContaining(
      [
        ['product-story', 'split-story'],
        ['announcement-ticker', 'ticker'],
        ['product-details-modal', 'modal'],
      ].map(([pattern, root]) => ({
        name: `aggressive-blocks/${pattern}`,
        categories: ['aggressive-blocks'],
        roots: [`aggressive-blocks/${root}`],
        invalid: [],
      }))
    )
  );
});
