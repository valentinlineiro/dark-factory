This project is an API, not a web app. Where this differs from the above, this wins.

There are no screenshots, no timing of screenshots and a single test run, not one per screen size. Do not report
a missing screenshot or a missing second screen size as a fault. Read each test for what a caller sees on the
wire: the request it makes, the status, headers and body it asserts. Fault a test that would pass against a
server that special-cases its inputs, asserts only the status and nothing of the body, or depends on state another
test leaves behind.
