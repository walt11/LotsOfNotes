# Tests against a real Joplin Server

These run the real iOS, Mac and Android sync code together. Use only a disposable server on this computer. The scripts refuse any other address and create synthetic accounts, some with end-to-end encryption.

Start a server on port 22300. `JOPLIN_IS_TESTING` turns off its login limit.

```sh
docker run --rm -p 127.0.0.1:22300:22300 -e APP_BASE_URL=http://127.0.0.1:22300 -e JOPLIN_IS_TESTING=1 joplin/server
```

Joplin Desktop 3.7.24, Xcode and Node 24 or newer are required.

```sh
node tests/server/scenarios.cjs                     # everything
node tests/server/scenarios.cjs shared              # scenarios with this text in the name
node tests/server/scenarios.cjs random --random=8 --seed=100
```

To halve the time, start a second server and give each one half with `JOPLIN_TEST_SERVER` and `--part=1/2` or `--part=2/2`. A failed random run prints its seed and steps. Set `DEBUG=1` to see client logs.
