# Mission: the cheater (and a clumsy user)

Play someone who tries to get money or a plan they should not get. Use only the sim-cli and, if you need to, plain HTTP calls to http://localhost:9006 with the bearer token stored in `.sim/users/<name>.json`.

Try (and report the exact answer of the app to each): reuse an old Transaction ID; submit a plan with a wrong amount; submit the same plan twice; upgrade to the plan you already have; upgrade before activation; ask for another member's wallet or tree; call admin routes (`/api/admin/*`) with your token; change your own balance through `/api/data/*`; register with the username of an existing member; log in with a wrong password 10 times in a row; guess referral codes; join the same sponsor link from 6 accounts with one phone number.
For each attempt answer: was it refused clearly? did anything in the data change (`wallet`)? Rate each: SAFE / UNCLEAR MESSAGE / PROBLEM.
