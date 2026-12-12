Prompt 1d117327-c9c94e03, 24 cases. A note is correct when the app produced it, every code check passes and the judge says so. Cost is what the tokens of each call would cost at the public API price; Claude Code adds about 1,000 input tokens per call that production does not send.

| model | notes | correct | accuracy | runs | passes 95% | not correct | set apart | attempts | writer tokens in / out | cost per note | cost per correct note | judge cost per note |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| claude-haiku-5-5 | 48 | 46 | 95.8% | 24/24, 22/24 | yes | 0 code, 0 judge, 0 unknown, 2 no note | 0 | 1.25 | 5164 / 3753 | $0.00239 | $0.00250 | $0.0268 |
| claude-sonnet-5-5 | 48 | 48 | 100% | 24/24, 24/24 | yes | 0 code, 0 judge, 0 unknown, 0 no note | 0 | 1.10 | 2205 / 1991 | $0.0243 | $0.0243 | $0.0276 |
| claude-opus-5-5 | 24 | 24 | 100% | 24/24 | yes | 0 code, 0 judge, 0 unknown, 0 no note | 0 | 1.04 | 2051 / 1335 | $0.0349 | $0.0349 | $0.0168 |

| case | model | run | result | why |
|---|---|---|---|---|
| c226-argentina | claude-haiku-5-5 | 2 | no_note | the validator rejected both drafts |
| c227-argentina | claude-haiku-5-5 | 2 | no_note | the validator rejected both drafts |
