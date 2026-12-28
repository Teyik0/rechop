import { McpServer } from "@modelcontextprotocol/server";

import type { McpTool, Scope } from "./tools";
import { isScopeSatisfied } from "./tools";

export const createMcpServer = <Caller>(
  tools: (McpTool<Caller> & { scope?: Scope })[],
  caller: Caller,
  instructions: string,
) => {
  const server = new McpServer(
    { name: "rechop", version: "1.0.0" },
    { instructions },
  );

  for (const tool of tools) {
    const { scope } = tool;
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
        ...(scope && {
          scopeChallenge: ({ authInfo }) => {
            const granted = new Set(authInfo?.scopes);
            return isScopeSatisfied(scope, granted)
              ? undefined
              : { scopes: [scope, ...granted] };
          },
        }),
      },
      async (input) => {
        const response = await tool.call(input, caller);
        return {
          isError: !response.ok,
          content: [{ type: "text", text: await response.text() }],
        };
      },
    );
  }

  return server;
};
