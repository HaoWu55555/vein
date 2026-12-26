# tickets: three small apps with mistakes

## One seat left

| Way to buy (`shop.blood`) | One after the other | Every order | With a power cut at every write |
|---|---|---|---|
| `buy`: looks, then takes, in a transaction | fine | **sold twice** | |
| `buy_in_two_steps`: takes in one step, no transaction | | fine | **the seat is lost** |
| `buy_safely`: takes in one step, in a transaction | | fine | fine |

## Paying (`pay.blood`)

`pay` takes the money in one transaction. No order and no power cut harms it, but when the answer to `COMMIT` is lost, the customer pays
again: twice for one order. `pay_once` writes a receipt with the number of the order first, and a second try finds it.

## A seat that is held for ten minutes (`hold.blood`)

`confirm` looks whether the seat is still held, and then sells it. When the ten minutes end in between, two people are told that the
seat is theirs. `confirm_safely` does both in one statement.

    blood test tickets --show-output

See `rehearse/README.md` for how it works.
