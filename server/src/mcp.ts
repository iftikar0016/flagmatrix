import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/**
 * The agent's window into Flagsmith is the official Flagsmith MCP server, filtered to read-only tools.
 * A tool is exposed only if it is on this allowlist AND the server annotates it readOnlyHint: true.
 * Writes never go through here: they happen in server code after a person approves (see apply.ts).
 */
export const MCP_READ_ALLOWLIST = [
  'get_feature_flag',
  'list_feature_multivariate_options',
  'list_project_segments',
  'get_project_segment',
  'list_feature_segments',
  'list_experiments',
  'list_metrics',
  'get_feature_code_references',
  'get_feature_evaluation_data',
  'list_project_features',
];

export interface McpTool { name: string; description: string; inputSchema: any }

export class FlagsmithMcp {
  private client: Client | null = null;
  tools: McpTool[] = [];
  readonly url: string;

  constructor(private apiKey: string, url = process.env.FLAGSMITH_MCP_URL || 'https://mcp.flagsmith.com/mcp') {
    this.url = url;
  }

  async connect(): Promise<void> {
    if (this.client) return;
    const transport = new StreamableHTTPClientTransport(new URL(this.url), {
      requestInit: { headers: { Authorization: `Api-Key ${this.apiKey}` } },
    });
    const client = new Client({ name: 'flagmatrix', version: '0.1.0' });
    await client.connect(transport);
    const { tools } = await client.listTools();
    this.tools = tools
      .filter((t) => MCP_READ_ALLOWLIST.includes(t.name) && (t.annotations as any)?.readOnlyHint === true)
      .map((t) => ({ name: t.name, description: (t.description ?? '').slice(0, 300), inputSchema: t.inputSchema }));
    this.client = client;
  }

  async call(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (!this.tools.some((t) => t.name === name)) throw new Error(`Tool ${name} is not available to the agent (read-only allowlist).`);
    await this.connect();
    const res: any = await this.client!.callTool({ name, arguments: args });
    const text = (res.content ?? []).map((c: any) => (c.type === 'text' ? c.text : '')).join('\n');
    if (res.isError) throw new Error(text.slice(0, 500) || 'MCP tool error');
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }

  async close() {
    await this.client?.close().catch(() => {});
    this.client = null;
  }
}
