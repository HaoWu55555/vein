# rehearse: an app tried together with its database

Give it an app and what people ask of it. It plays their requests on a real blood-pg inside the test: in every order, or in many random
ones, while the power goes, a connection breaks or time passes. What goes wrong is told as a short story, with a seed that plays it again.

```blood
fn shop(job: rehearse.Job) -> rehearse.Step {
    provide { rehearse.Replay(job) } { rehearse.play(job, { => try setup() }, { who, does => try buy(who) }, { all => try wrong(all) }) }
}

test "one seat is sold once" {
    provide { rehearse.Nowhere } { rehearse.every_order(["Ann: buy", "Bob: buy"], shop, .Any).holds() }
}
```

The app has three parts: `setup`; a request, which is told who asks and for what, and gives the answer; and `wrong`, which looks at the
database and all answers in the end and says what is wrong, or "". A request that the power cut short has no answer.
Two lines with the same name are one person, who waits for the first answer.

- **Harm.** `.Power` cuts the power at a write. `.Lost` breaks one connection: before a statement arrives, before its answer does, or
  before the person hears the end. Then the person asks for the same again, as people do. `.Any` tries both, one in each run.
- **Time.** A line such as `"time: 11 min"` lets that time pass, at any point. `std.sys.Clock` and `now()` in SQL show the same clock.
  The database ends transactions that were left open for 5 minutes, as the server does.

| | |
|---|---|
| `in_turn(lines, app)` | One request after the other, as in an ordinary test |
| `every_order(lines, app, harm)` | Every order of the statements, and each again with the harm at every place. For two or three short requests |
| `some_orders(lines, app, harm, count, seed)` | Random orders, each again with the harm at one random place. For more |
| `again(lines, app, seed)` | One run again, from the last line of a story |

What is found is made smaller first: fewer requests, fewer changes of turn. This tries a few hundred runs, so the story is short but not always the shortest.

## How it works

A request may use the database and the clock and nothing else, and the compiler sees to that. So what it does next depends only on
what the database has answered, and when. To let it go on by one statement, it is run again from its beginning with the answers that it has had, and stopped
at the first new question. The server's own code handles the messages (`pgd/server/inside.blood` in blood-pg); the disk and the clock are simulated,
and there is no network.

## Not there yet

- Requests that use random numbers or another service.
- More than one harm in a run.
- The work of an app itself takes no time, and its `sleep` ends at once. Only a `time:` line and the messages (1 ms each) move the clock.
- blood-pg lets one transaction write at a time, and Postgres locks rows: some mistakes that show up on Postgres cannot happen here.
- Blood's own SQLite in the same program: its package has the same name as the storage of blood-pg, `bsqlite`.

`tickets/` is a small shop with two mistakes, and `tasks/` is the example app of vein, with its `store.blood` unchanged.
