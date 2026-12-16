![Me](public/gh-cover.png)

<p align="center">
  <b>matteing.com</b><br />
  <span align="center">My personal website</span>
</p>

## Features

- **Easy to host**: Website is statically generated on Vercel.
- **Fast**: static site generation, image optimization w/ placeholders, incremental static regeneration.

## Stack

This website is built using the following technologies:

- React
- TypeScript
- NextJS
- TailwindCSS

## Development

Node and pnpm versions are managed by [mise](https://mise.jdx.dev/).

```sh
mise trust
mise install node pnpm
mise run setup
mise run dev
```

Use `mise run build` for a production build and `mise run test` for tests.

## Apple Music configuration

Configure `.env.local` using `.env.example`: Apple Music tokens, the blog's
`MUSIC_SYNC_URL`, and a `MUSIC_SYNC_SECRET` matching the server. The server also
needs `REDIS_URL` for playback state.

From the repo in iTerm, run:

```sh
caffeinate -i mise run music:sync
```

Leave the tab open; Ctrl+C stops syncing. On macOS, `caffeinate` prevents idle
sleep while it runs. Syncing needs no site dependency install. Playback is
estimated from account history and starts after the next track change.

### Strawberry music feed

Set `MUSIC_SOURCE=strawberry`, `STRAWBERRY_URL`, and `STRAWBERRY_MUSIC_KEY` in the website server environment. Issue a dedicated `music:public:read` key through `POST /v1/keys`. Set Strawberry’s `MUSIC_WEBSITE_ORIGIN` to the exact website origin, including the port for local testing.

The player loads current playback and recent albums together from `GET /v1/music/playback`, then subscribes to track changes with a two-minute browser ticket. If the socket drops, HTTP polling resumes. Playback expires locally even when both connections are down. Set `MUSIC_SOURCE=legacy` to use the existing source again.

Select Spotify or Apple Music in Strawberry’s Music settings. The website automatically shows the selected source’s current song and recent albums. Both REST and the socket use the same source. Spotify links and static covers stay on Spotify hosts. No Spotify tokens belong on the website.

Apple album animation and color come from Strawberry in both playback modes. Set the server-only `STRAWBERRY_URL` and `STRAWBERRY_MUSIC_KEY` to enable artwork. The player can still show the track’s static cover and color while Strawberry is unavailable.
