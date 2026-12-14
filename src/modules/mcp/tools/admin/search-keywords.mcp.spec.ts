import { allTools, listToolNames } from '../registry';

const SEARCH_KEYWORD_TOOL_NAMES = [
  'admin_list_search_keyword_rules',
  'admin_create_search_keyword_rule',
  'admin_update_search_keyword_rule',
  'admin_delete_search_keyword_rule',
  'admin_lookup_products_for_search_keywords',
  'admin_update_product_search_keywords',
  'admin_reapply_search_keywords',
] as const;

describe('MCP search keyword tools', () => {
  it('registers admin search keyword tools', () => {
    const names = listToolNames();
    for (const name of SEARCH_KEYWORD_TOOL_NAMES) {
      expect(names).toContain(name);
    }
  });

  it('marks write tools as writes', () => {
    const tools = allTools();
    const writeNames = new Set([
      'admin_create_search_keyword_rule',
      'admin_update_search_keyword_rule',
      'admin_delete_search_keyword_rule',
      'admin_update_product_search_keywords',
      'admin_reapply_search_keywords',
    ]);

    for (const tool of tools) {
      if (!writeNames.has(tool.name)) {
        continue;
      }
      expect(tool.writes).toBe(true);
      expect(tool.role).toBe('admin');
    }
  });
});
