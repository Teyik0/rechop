import { McpServer } from "@modelcontextprotocol/server";
import type { Delegation } from "@spice-world/server/plugins/auth.plugin";

import type { RouteTool } from "./tools";
import { isScopeSatisfied } from "./tools";

export const createMcpServer = (
  tools: RouteTool[],
  delegation: Delegation,
  instructions: string,
) => {
  const server = new McpServer(
    { name: "spice-world", version: "1.0.0" },
    { instructions },
  );

  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
        scopeChallenge: ({ authInfo }) => {
          const granted = new Set(authInfo?.scopes);
          return isScopeSatisfied(tool.scope, granted)
            ? undefined
            : { scopes: [tool.scope, ...granted] };
        },
      },
      async (input) => {
        const response = await tool.call(input, delegation);
        return {
          isError: !response.ok,
          content: [{ type: "text", text: await response.text() }],
        };
      },
    );
  }

  return server;
};
