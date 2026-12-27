# Castreel Skills

Ask Claude Code, Codex, Cursor, or another coding agent to make Shorts and podcasts with your own [Castreel](https://shorts.leesiyuan.com) account.

| Skill | What it does | Try asking |
|---|---|---|
| **castreel-shorts** | Writes a script with you, renders a captioned vertical video, and publishes it when you approve | "Make a Short about why we dream" |
| **castreel-podcasts** | Turns a topic, article, or notes into a narrated episode and publishes it when you approve | "Turn these notes into a two-minute podcast" |
| **[Marketing Skills](https://github.com/coreyhaines31/marketingskills)** by Corey Haines | Social posts, copywriting, SEO, launches, and more | "Write a launch plan for my podcast" |

## Install

### Claude Code

Run these inside Claude Code, one at a time:

```
/plugin marketplace add lsyurea/castreel-skills
/plugin install castreel@castreel-skills
/plugin install marketing-skills@castreel-skills
```

### Codex, Cursor, and other agents

```bash
npx skills add lsyurea/castreel-skills
npx skills add coreyhaines31/marketingskills
```

Shorts and podcasts need Node.js 18.3 or newer. Marketing Skills is installed from its author's repository, so you get updates directly.

## Your account

The first time you ask for a Short or podcast, your agent gives you a link and a code. Open the link, sign in with Google or GitHub, check that the code matches, and approve it.

- **Everyone uses their own account.** What you make goes to your profile and uses your plan's monthly allowance. The free plan includes 3 renders a month.
- **Several accounts work side by side.** Tell your agent which one to use, such as "use my work Castreel account".
- **Your sign-in stays on your computer**, in a private file in `~/.config/castreel/`. The skills tell your agent never to open it.
- **Access is limited.** An agent can make drafts and publish them on Castreel. It can't post to your YouTube or TikTok, delete anything, or see your email or billing.
- **You can disconnect an agent at any time** at [shorts.leesiyuan.com/skills](https://shorts.leesiyuan.com/skills). Sign-ins also expire after 90 days without use.

Everything published on Castreel is public. The skills ask for your approval before using your allowance and again before publishing.

## Development

Both skills carry the same `scripts/castreel.mjs`, so that each one works on its own. Edit the copy in `castreel-shorts`, copy it to `castreel-podcasts`, and run the tests:

```bash
node --test tests/*.test.mjs
```

Set `CASTREEL_URL` to use a different Castreel server.

## License

[MIT](LICENSE). Marketing Skills is © Corey Haines, also under the MIT License.
