# Demo: an app and its database, tried together

Apps that use vein, played on a real blood-pg inside the test: in every order, while the power goes, a connection breaks or time passes.

    cd demo && blood pkg fetch && blood test --release

| | |
|---|---|
| `rehearse/` | The library that does it |
| `tickets/` | Three small apps with mistakes that ordinary tests do not see: a seat sold twice, an order paid twice, a seat held too long |
| `tasks/` | The example app of vein. `store.blood` is a copy of `example/store.blood`, unchanged |
| `why/` | A web page of invoices whose values explain themselves. Not played in a test but run: see its README. It has a workspace of its own |

It has a workspace of its own and names vein and blood-pg by commit. After a change in vein, put the new commit into
`tickets/package.blood` and `tasks/package.blood`, and run `blood pkg lock`.
