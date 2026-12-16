/**
 * Help Command
 */

// Version is injected at build time via Vite's define
declare const __CLI_VERSION__: string;
export const VERSION = typeof __CLI_VERSION__ !== 'undefined' ? __CLI_VERSION__ : 'dev';

export async function help(): Promise<void> {
  console.log(`
fox-pilot@${VERSION}
Browser automation for AI agents via Firefox

USAGE:
  fox-pilot <command> [args] [options]

NAVIGATION:
  open <url>                    Navigate to URL
  back                          Go back
  forward                       Go forward
  reload                        Reload page
    --wait-until <event>        load (default), domcontentloaded, commit or none
    --timeout <ms>              Time to wait for the page (default: 30000)

SNAPSHOT:
  snapshot                      Get accessibility tree with refs
    -i, --interactive           Show only interactive elements
    -c, --compact               Remove empty structural elements
    -d, --depth <n>             Limit tree depth
    -s, --scope <selector>      Scope to selector
    --delta                     Show only the changes since the last snapshot
                                (+ added, - removed, ~ changed)

INTERACTION:
  click <selector>              Click element
  dblclick <selector>           Double-click element
  fill <selector> <text>        Clear and fill input
  type <selector> <text>        Type into element (append)
  press <key> [selector]        Press key (Enter, Tab, Control+a)
  select <selector> <value>     Select dropdown option (value or visible text)
  check <selector>              Check checkbox
  uncheck <selector>            Uncheck checkbox
  hover <selector>              Hover element
  scroll <dir|selector> [px]    Scroll (up/down/left/right or to element)

  Options of click, dblclick, fill, type, select, check, uncheck and hover:
    --force                     Skip the actionability checks
    --timeout <ms>              Wait for the element to be actionable (default: 2000)
    --observe                   Show the snapshot changes that the action caused
                                (also for press; use -i and -c for the snapshot)

  Before an action, the element is scrolled into view and must be visible,
  enabled (not for hover) and not covered by another element. Error codes: ELEMENT_NOT_FOUND,
  ELEMENT_DETACHED, ELEMENT_NOT_VISIBLE, ELEMENT_DISABLED, ELEMENT_COVERED,
  NOT_EDITABLE, INVALID_VALUE, INVALID_ELEMENT, STATE_NOT_CHANGED.

GET INFORMATION:
  get text <selector>           Get text content
  get html <selector>           Get innerHTML
  get value <selector>          Get input value
  get attr <selector> <attr>    Get attribute
  get title                     Get page title
  get url                       Get current URL
  get count <selector>          Count matching elements

STATE CHECKS:
  is visible <selector>         Check if visible
  is enabled <selector>         Check if enabled
  is checked <selector>         Check if checked

SCREENSHOTS:
  screenshot [path]             Take screenshot
    -f, --full                  Full page screenshot

WAITING:
  wait <selector>               Wait for element visible
    --state <state>             visible (default), hidden, attached or detached
  wait <ms>                     Wait for duration
  wait --text "..."             Wait for text to appear
  wait --url "<pattern>"        Wait for URL: glob (**/login), /regex/ or part
  wait --load [state]           Wait for load (default), domcontentloaded
                                or networkidle
  wait --fn "<js>"              Wait until a JavaScript condition is true
    --timeout <ms>              Time to wait (default: 30000)

SEMANTIC LOCATORS:
  find role <role> [action]     Find by ARIA role
  find text <text> [action]     Find by text content
  find label <label> [action]   Find by label
  find placeholder <ph> [action] Find by placeholder
    --name "..."                Filter by accessible name
    --index <n>                 Select nth match
    --exact                     Exact text match

TABS:
  tab                           List all tabs (→ marks the agent tab)
  tab new [url]                 Open new agent tab (not activated)
  tab close [id]                Close tab (default: agent tab)
  tab <index>                   Make tab the agent tab (not activated)

SESSIONS:
  session                       Show the session and its agent tab
  session release               Release the session (the tab stays open)

CONTAINERS:
  container                     List Firefox containers

FRAMES:
  frame                         List frames of the tab (→ marks the selected frame)
  frame <frameId>               Run next commands in this frame (iframe)
  frame main                    Run next commands in the main frame
  Snapshots mark iframes with [frameId=N]. Refs (@e1) belong to the frame
  of their snapshot. A new page in the tab selects the main frame again.

CONSOLE & ERRORS:
  console                       Show console messages of the tab
    --level <levels>            Filter: log, info, warn, error, debug (comma-separated)
    --clear                     Clear the messages after showing them
  errors                        Show uncaught errors and unhandled rejections
    --clear                     Clear the errors after showing them
  Capture starts when the page starts loading. Messages logged before
  (for example in a tab opened before the extension started) are missed.

AGENTS:
  mcp                           Start an MCP server on stdio (session "mcp",
                                global options apply)
  skills                        Print the agent skill (SKILL.md)
    --path                      Print the path of SKILL.md

INSTALLATION:
  install                       Install native messaging host
  uninstall                     Uninstall native messaging host

BATCH:
  batch [file]                  Run JSON commands in one round trip
                                (reads stdin when no file is given)
    --stop-on-error             Skip the commands after the first failure

SECURITY:
  security                      Show the effective security settings

OTHER:
  eval <javascript>             Execute JavaScript
  help                          Show this help
  version                       Show version

OPTIONS:
  --json                        Output as JSON
  --endpoint <url>              WebSocket URL of the native host
                                (default: $FOX_PILOT_URL or ws://localhost:9222)
  --token <token>               Authentication token (prefer $FOX_PILOT_TOKEN:
                                other users can see command-line arguments)
  --tab-mode <group|window>     Where to open the agent tab (default: popup setting, group)
                                  window: separate window without focus
                                  group:  background tab in a "Fox Pilot · <session>" group
  --tab-id <id>                 Run the command in this tab, not the agent tab
  --session <name>              Session name (default: $FOX_PILOT_SESSION or "cli")
                                Each session has its own agent tab
  --container <name>            Firefox container of the agent tab:
                                  default:   no container (share your logins)
                                  temporary: new container of the session,
                                             removed by "session release"
                                  <name>:    container with this name (created
                                             when missing) or cookie store ID
  --frame <frameId>             Run the command in this frame (see 'frame')
  --allowed-domains <list>      Only allow these domains (comma-separated)
  --content-boundaries          Wrap page content in markers with a nonce
  --policy <rules>              Policy for sensitive actions, for example
                                evaluate=confirm,upload=deny,newDomain=confirm
                                (allow, confirm or deny)

ENVIRONMENT:
  FOX_PILOT_TOKEN               Authentication token
  FOX_PILOT_URL                 Same as --endpoint
  FOX_PILOT_ALLOWED_DOMAINS     Same as --allowed-domains
  FOX_PILOT_CONTENT_BOUNDARIES  Same as --content-boundaries (1 or 0)
  FOX_PILOT_POLICY              Same as --policy

AGENT TAB:
  Commands run in a tab of their own, not in the tab you look at.
  The first command opens it. Each session (--session) has its own agent tab.
  If you close it, commands fail with TAB_GONE until open or tab new opens a new one.

SELECTORS:
  @e1, @e2, ...                 Refs from snapshot (recommended). An element keeps
                                its ref until the page changes; an old ref
                                fails with STALE_REF: take a new snapshot
  #id                           CSS ID selector
  .class                        CSS class selector
  element                       CSS tag selector

EXAMPLES:
  fox-pilot open example.com
  fox-pilot snapshot -i -c
  fox-pilot click @e2
  fox-pilot fill @e3 "user@example.com"
  fox-pilot find role button click --name "Submit"
  fox-pilot wait --text "Success"
  fox-pilot screenshot /tmp/result.png
  fox-pilot open example.com --container "Fox Pilot"
  fox-pilot open example.com --tab-mode group
  fox-pilot --session agent-2 open example.com
  fox-pilot click @e2 --frame 5
  fox-pilot console --level warn,error
  echo '[{"method":"navigate","params":{"url":"https://example.com"}},
         {"method":"getTitle"}]' | fox-pilot batch
`);
}

export async function version(): Promise<void> {
  console.log(`fox-pilot@${VERSION}`);
}
