# AGENTS.md

## NestJS

- Check `package.json` for the installed version. Before adding a dependency or writing framework infrastructure, look for a first-party integration in the [NestJS docs index](https://docs.nestjs.com/llms.txt).
- For request validation, follow the existing Zod and `StandardSchemaValidationPipe` pattern. For the `@Body({ schema })`, `@Param('id', { schema })`, and class-based `ValidationPipe` APIs, see the [validation guide](https://docs.nestjs.com/application/validation.md).

## TypeScript and tests

- Use ESM with `.js` relative import specifiers and `import.meta.dirname`.
- Use Vitest and `vi.fn()` for mocks.

## Production diagnosis

Investigate deployed behavior with traces, logs, metrics, and release data. When NestJS Observe is configured, use the [Observe MCP server](https://www.observe.nestjs.com/documentation/mcp) or the dashboard's **Copy agent prompt** on the affected request or error.
