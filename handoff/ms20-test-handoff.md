# Handoff: publish ms20-test.html

For Claude Code, working in the repo of JP's Just the Docs (Jekyll) site.

## The job

Publish one file, `ms20-test.html`, from this folder to the site so it is reachable over HTTPS. Nothing else.

Ask JP which path he wants it served at if he has not said. The default is the site root, giving `https://<site>/ms20-test.html`.

## Rules

- Copy the file in unchanged. Do not edit it, reformat it or minify it.
- Do not add front matter. Without front matter Jekyll treats it as a static file and copies it through untouched. With front matter Jekyll would run it through Liquid and may wrap it in the site layout.
- Do not add it to the navigation and do not link to it from any page. It is an unlisted page that JP sends to one person.
- Check `_config.yml` so that no `exclude` entry keeps the file out of the build.
- Do not add any other file from this folder to the site.

## Checks before reporting done

1. After a local build, the built copy is byte-identical to the source: `diff ms20-test.html _site/<path>/ms20-test.html` prints nothing.
2. The live URL returns 200 over HTTPS.
3. The response has no `Permissions-Policy` header that turns off `serial`: `curl -sI <url> | grep -i permissions-policy`. If one is present and restricts `serial`, stop and tell JP, because the page cannot reach a serial port under that policy.
4. In Chrome or Edge the page shows the heading "MS20 serial test", a blue Connect button, and "Page version 1." at the bottom. The red box saying the browser cannot use serial ports is not shown.

## Report back

Give JP the final URL and the result of each check.

## What the page is

A one-off diagnostic for a Lindos MiniSonic MS20 audio analyser. It uses the browser's Web Serial API to find the unit's serial settings, send a fixed list of commands, and record every byte that comes back to a log file the person saves and returns. It is self-contained: all CSS and JavaScript are inline and it makes no network requests.
