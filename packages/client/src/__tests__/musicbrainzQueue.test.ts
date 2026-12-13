import { musicBrainzQueue } from "../musicbrainzQueue";

afterEach(() => {
  jest.useRealTimers();
});

it("spaces concurrent requests and gives searches the next slot ahead of queued covers", async () => {
  jest.useFakeTimers({ now: 0 });
  const wait = musicBrainzQueue(1100);
  const starts: string[] = [];
  const cover = () => wait("artwork").then(() => starts.push(`cover ${Date.now()}`));
  const search = () => wait("search").then(() => starts.push(`search ${Date.now()}`));
  const requests = [cover(), cover(), cover(), search()];

  await jest.advanceTimersByTimeAsync(1099);
  expect(starts).toEqual(["cover 0"]);
  await jest.advanceTimersByTimeAsync(2201);
  await Promise.all(requests);
  expect(starts).toEqual(["cover 0", "search 1100", "cover 2200", "cover 3300"]);
  expect(jest.getTimerCount()).toBe(0);

  await jest.advanceTimersByTimeAsync(4000);
  await search();
  expect(starts.at(-1)).toBe("search 7300");
});
