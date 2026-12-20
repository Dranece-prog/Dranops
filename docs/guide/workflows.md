# Workflows

A workflow runs a ticket as a series of steps, in one conversation, each in its
own agent CLI process with its model, its permissions and its prompt: analysis,
plan, implementation, tests, reviews, delivery, or steps of your own.

## Automatic or waiting for you

Each step is **automatic** (it runs with no click) or **human** (a gate: the
workflow stops and a card waits). Three templates are shipped (trivial,
standard, critical); each makes the delivery wait for you. The launch card
shows every step of the chosen template, with its mode and its model: change
them, then **Start**. Starting means you have accepted the modes.

```sh
dranops start --ticket WEB-1 --workflow shipped-standard \
  --mode review=human --step-model implementation=sonnet
```

## Who may change what

An agent may make the workflow **safer** at once: turn a step to human, add a
review, move a step to a more capable model; you are told. It may not make it
**more automatic or cheaper**: the analysis proposes that on a card, and you
accept or decline. What you chose yourself is never overwritten.

A step that fails runs again on a more capable model.

## Gates

At a gate, the instance shows the step's summary. **Approve** goes on;
**Rework** sends it back with your comment.

```sh
dranops gate WEB-1 plan approve
dranops gate WEB-1 delivery rework --comment "Keep the old API"
```

After a step that changes the branch, Dranops suggests the reviews the change
calls for (security, performance, dead code); `dranops workflow add` adds one.

## Delivery

When the delivery is done, Dranops opens the branch's pull request (through the
GitHub CLI) and comments on the GitHub issue, or notes it on a local ticket.

## Templates

An instance's workflow can be saved as a template, global or for a project; the
template editor adds, removes and reorders steps and sets their mode, agent and
model. A template is copied into an instance when it starts: editing it later
does not change running instances.

## From the command line

```sh
dranops workflow WEB-1                          # steps, modes, models, costs
dranops workflow mode WEB-1 unit-tests human
dranops workflow model WEB-1 unit-tests haiku
dranops workflow skip WEB-1 unit-tests
dranops step WEB-1                              # run the next steps, up to a gate
```
