# ⚙️ Multi-step Processes

> 📑 **Quick Reference:** [condensed cheat-sheet](QuickReference/Multi-StepProcesses.md) for last-minute review.


Learn about multi-step processes and how to handle them in your system design with distributed transactions, sagas, workflow systems, and durable execution.

> **Overview**: Real production systems must survive failures, retries, and long-running operations spanning hours or days. These often take the form of multi-step processes or sagas that coordinate dozens of (flaky) services and systems, and they are a continual source of operational and design challenges for engineers. Workflow systems, event-driven sagas, and durable execution are the solutions to this problem, and they show up constantly in system design interviews.

## 📋 Table of Contents
- [Layman's Explanation](#laymans-explanation)
- [The Problem](#the-problem)
- [Solutions](#solutions)
- [When to Use in Interviews](#when-to-use-in-interviews)
- [Common Deep Dives](#common-deep-dives)
- [Conclusion](#conclusion)
- [Key Takeaways](#key-takeaways)
- [Related Concepts](#related-concepts)

---

## 🧒 Layman's Explanation

Think of an online order as a checklist: charge the card, reserve the item, print a label, wait for a picker, email the customer. Any step can fail, and the computer running it can crash halfway. A **workflow engine** is a meticulous assistant who writes each finished step in a notebook that survives a sick day. A fresh assistant opens the same notebook and carries on from where the last one stopped. If a late step falls through, the assistant walks the checklist backwards and undoes earlier work, such as refunding the card (a **compensation**).

```mermaid
flowchart LR
    O["Order checklist<br/>(multi-step process)"] --> A["Assistant does each step<br/>(workflow engine)"]
    A --> N["Notebook of finished steps<br/>(durable history)"]
    N -->|"crash: new assistant resumes"| A
    A -->|"a step fails"| U["Walk backwards and undo<br/>(compensations)"]

    style O fill:#EAF5FD
    style A fill:#FFF6C9
    style N fill:#DDF3EC
    style U fill:#FCE5EA
```

## ⚠️ The Problem

Building reliable multi-step processes in distributed systems is startlingly hard. While clean systems like databases often get to deal with a single "write" or "read", real applications often need to coordinate dozens of (flaky) services and systems to do the user's bidding, and doing this quickly and reliably is a common challenge.

Jimmy Bogard has a great talk about this titled ["Six Little Lines of Fail"](https://www.youtube.com/watch?v=VvUdvte1V3s) with the premise that distributed systems make even a simple sequence of steps like this surprisingly hard (if you haven't had to deal with systems like this before, it's a great watch).

Consider an e-commerce order fulfillment workflow: charge payment, reserve inventory, create a shipping label, wait for a warehouse worker to pick the item, and send the confirmation email. Each step involves calling different services or waiting on humans, any of which might fail or timeout. Some steps require us to call out to external systems (like a payment gateway) and wait for them to complete. During the orchestration, your server might crash or be deployed to. And maybe you want to make a change to the ordering or nature of steps! The messy complexity of business needs and real-world infrastructure quickly breaks down our otherwise pure flow chart of steps.

![Order Fulfillment Nightmare](assets/iwzGWwURy7Ss.1w2p6x57pmik0.svg)

There are, of course, patches we can organically make to processes like this. We can fortify each service to handle failures, use delay queues and hooks to handle waits and human tasks, etc. but overall each of these things makes the system more complex and brittle. We interweave system-level concerns (crashes, retries, failures) with business-level concerns (what happens if we can't find the item?). Not a great design!

Workflow systems, event-driven sagas, and durable execution are the solutions to this problem, and they show up in many system design interviews, particularly when there is a lot of state and a lot of failure handling. AI system design interviews lean on this even harder, since agent pipelines are long chains of exactly these flaky, stateful steps. Interviewers love to ask questions about this because it dominates the oncall rotation for many production teams and gets at the heart of what makes many distributed systems hard to build well.

In this article, we'll cover what they are, how they work, and how to use them in your interviews.

[Uber](https://www.hellointerview.com/learn/system-design/problem-breakdowns/uber#multi-step-processes)

[Payment System](https://www.hellointerview.com/learn/system-design/problem-breakdowns/payment-system#multi-step-processes)

## 🛠️ Solutions

To motivate the discussion, let's work through different approaches to building reliable multi-step processes, starting simple and building up to sophisticated workflow systems, with our e-commerce order fulfillment workflow as the running example.

The approaches form a natural evolution, each one absorbing a problem the previous one forced you to hand-roll:

```mermaid
graph LR
    S["Single-server<br/>primitives<br/>(a crash loses<br/>all progress)"] -->|"persist state +<br/>add compensations"| SA["Saga pattern<br/>steps + matching<br/>undo actions"]
    SA -->|"store the stream<br/>of events, not state"| EC["Event-driven<br/>choreography<br/>(durable log · Kafka)"]
    EC -->|"want central control<br/>+ visibility"| WO["Workflow<br/>orchestration<br/>(Temporal ·<br/>Step Functions)"]

    style S fill:#FCE5EA
    style SA fill:#FFF6C9
    style EC fill:#FFF6C9
    style WO fill:#DDF3EC
```

### Single Server Primitives

The simplest thing we can build is let one server handle the whole thing. Our API server gets an order from a user and just walks through the steps in order: charge the payment, reserve the inventory, create the shipping label, send the confirmation email. One after another, top to bottom, then it responds.

```python
async def fulfill_order(order: Order) -> OrderResult:
    try:
        await charge_payment(order)
        await reserve_inventory(order)

        # Woops, server crashed here! Sorry, customer!

        await create_shipping_label(order)
        await send_confirmation_email(order)
        return OrderResult(success=True)
    except Exception as error:
        return OrderResult(success=False, error=str(error))
```

![Single Server Primitive](assets/uHBFzN_zB36O.0v_la8ybk-r-3.svg)

If we'd never had to think about anything going wrong, or scaling, this is exactly where we'd start. But it has at least two serious problems as soon as you need reliability guarantees and more complex coordination.

1. **Crashes and Failures**: What happens when the server crashes after charging payment but before reserving inventory? When the server restarts, it has no memory of what happened.
2. **Callback Routing**: And think about the payment gateway: it doesn't answer on the same connection. Instead it calls us back minutes later with a webhook, an HTTP request the gateway makes to an endpoint we host. If we've scaled out to several API servers behind a load balancer, that callback can land on a completely different host than the one that started the order, and that host has no idea which in-flight order the callback belongs to. Are we stuck with a single host with no way to scale or replicate?

Not really. You could patch over this: persist the order's state to a database after each step so no single host has to remember it, and route callbacks through a pub/sub layer so whichever server is free can load the order and continue where the last one left off. That would give you something like this:

![Single Server Orchestration with State](assets/CTn-pHyO_XR8.2h74lvq9va74f.svg)

But we **still** have more problems to solve.

- We're manually building a state machine with careful database checkpoints after each step. And the database remembers our progress, but it doesn't _act_ on it. If a server dies mid-order, the row just sits there. Something has to notice the stalled order, decide which step is safe to retry, and claim the work without a second server grabbing it at the same time. That's a poller, a locking scheme, and retry logic, all hand-rolled.
- We still haven't solved _compensation_ (undoing steps that already committed). If inventory reservation fails, we need to refund the payment. If shipping fails, we need to release the inventory reservation.

The never-ending list is indicative of a structural problem. Our architecture becomes a mess of state management, error handling, and compensation logic scattered across our application servers. The diagram actually doesn't look _that bad_, but a real world implementation is a tangled ball of wires and spaghetti code.

> If you're just reading about systems like this for the first time, these problems might not sound that bad. But if you've operated one, there's a good chance it's been an ongoing source of pain for your company! That's why this pattern tends to show up in interviews: it probes the candidate's experience in addition to their problem-solving knowledge.

Where do we go from here?

### The Saga Pattern

Once we start to accumulate a lot of steps and interesting failure handling, we're usually looking at a **saga**. The word means a long, detailed series of events (think the Star Wars saga), which is exactly what these processes become.

In software, a saga is a sequence of local steps where each step has a matching _compensating action_ that undoes it. You run the steps one at a time, and if a later one fails, you walk backwards firing those compensations to unwind whatever already happened.

Why not just wrap all the steps in one big distributed transaction? Because nobody can hold a lock that long. Two-phase commit keeps every participant locked while the slowest one decides, a stalled coordinator stalls everyone, and external systems like your payment gateway don't speak your transaction protocol anyway. No amount of cleverness gets us atomicity across services we don't control. Sagas accept this and work with it: rather than guaranteeing that all the steps happen together or not at all, they guarantee that whatever did happen can be undone.

Our order is a textbook saga: if shipping falls through, you release the inventory and refund the charge. Each step commits on its own, so nothing holds a lock across services while it waits. The price is a brief window of inconsistency. Right after the charge, the customer is out the money for an order that hasn't shipped, so you let the order sit in a "pending" state until it does. And compensations deserve the same paranoia as forward steps: a refund can fail just like a charge, so they need their own retries and idempotency, with a human escape hatch for the ones that still won't go through.

There are two ways to coordinate a saga.

1. The first is called **choreography**: there is no coordinator at all. Each worker subscribes to the events it cares about, does its piece, and emits new events for the next worker to react to. The overall flow isn't written down anywhere; it emerges from those reactions, like dancers who each know their own steps. Choreography works great for fully independent services (e.g. those owned by independent teams that are not tightly coupled) and for mid-complexity workflows.
2. The other is **orchestration**, where a single coordinator owns the flow and tells workers what to do. Because the whole sequence lives in one place, orchestration works best for very complex workflows where you need central control and visibility.

Either way, that coordination has to survive crashes. If the thing running your saga dies after charging the payment but before reserving inventory, it has to come back and know exactly where it left off. That bookkeeping, state that outlives crashes, retries, and all the compensation logic, is the hard part, and it's the part we'd rather not build by hand.

### Event-Driven Choreography

If we want to move toward choreography, a more principled evolution of our primitive single-server approach is to stop storing the _current_ state and instead store the _stream of events_ that got us there, then let workers react to those events to drive the process forward.

The most common way to store events is to use a durable log and Kafka is a popular choice, although [Redis Streams](https://www.hellointerview.com/learn/system-design/deep-dives/redis#redis-for-event-sourcing) could work in some places. If you've heard the term _event sourcing_, it's a close cousin: event sourcing treats this log as the source of truth and derives state from it, while here we're mainly using the log to coordinate work. The two often travel together but don't have to.

![Event Store](assets/G3gao4pA_BBD.1d6f4kl1bq4i_.svg)

The event store does double duty: it holds the entire history of the system, and it drives the next steps. Whenever something happens that we need to react to, we write an event to the store. Workers (ordinary service processes subscribed to the log) consume events, perform their work, and emit new events.

So the payment worker sees "OrderPlaced" and calls our payment service. When the payment service calls back later with the status, the Payment Worker emits "PaymentCharged" or "PaymentFailed". The inventory worker sees "PaymentCharged" and emits "InventoryReserved" or "InventoryFailed". And so on. Compensation flows the same way, just backwards: the payment worker also subscribes to "InventoryFailed", and reacts by issuing the refund and emitting "PaymentRefunded".

Our API service is now just a thin initiating wrapper around the event store. When the order request comes in, we emit an "OrderPlaced" event and the system springs to life to carry the event through the system. Rather than services exposing APIs, they are now just workers who consume events.

> LinkedIn has a great post from 2013 about architecture around durable logs which may help you to understand the intuition behind using durable logs for this pattern.

This gives us:

- **Fault tolerance**: Workers consume the log as a consumer group, committing their position only after an event is fully processed. If a worker dies, its partitions are reassigned and the next worker resumes from the last committed position, so nothing is lost. Some events may get processed twice in the handoff, which is why workers need to be idempotent (a theme that will keep coming back).
- **Scalability**: We can add more workers to handle higher load, up to the topic's partition count.
- **Observability**: The log itself is a complete audit trail of everything that happened.
- **Flexibility**: Appending a new reaction is easy, since it's just a new worker consuming existing events. Inserting a step into the middle of the chain is harder: the neighbors' event contracts have to change.

Good stuff! But we're building significant infrastructure to make it work like event stores, message queues, and worker orchestration. For complex business processes, this becomes its own distributed systems engineering project.

The audit trail is real, but the hard part is making sense of it at scale. Why was there no worker pool to pick up this particular PaymentFailed event? What chain of events led to this InventoryReserved event? Answering those means building tooling on top of the log. Thousands of redundant internal tools have been built across the industry to do exactly that, and good engineers will be skeptical of oversimple solutions to these problems.

All told, choreography is a good solution for mid-complexity processes. Past that, the implicit flow becomes the problem: no single place knows the whole sequence, so changing it means changing event contracts across many workers. The hairiest workflows want a central coordinator, which brings us to orchestration.

### Workflow Orchestration

For orchestration, what we really want to do is to describe a _workflow_, a reliable, long-running process that can survive failures and continue where it left off. Our ideal system needs to be robust to server crashes or restarts instead of losing all progress and it shouldn't require us to hand-roll the infrastructure to make it work.

Enter workflow systems and durable execution engines. These give you the event-driven benefits we just covered plus a durable saga coordinator, without requiring you to build the infrastructure yourself. Just as [Flink](https://www.hellointerview.com/learn/system-design/deep-dives/flink) gives you a higher-level way to describe streaming event processing, workflow systems and durable execution engines give you a language to describe the high-level flow of your system while they handle the orchestration. Where the two camps differ is in how those workflows are described and managed.

#### Durable Execution Engines

Durable execution is a way to write long-running code that can move between machines and survive system failures and restarts. Instead of losing all progress when a server crashes or restarts, durable execution systems automatically resume workflows from their last successful step on a new, running host. Most durable execution engines use _code_ to describe the workflow. You write a function that represents the workflow, and the engine handles the orchestration of it.

The most popular durable execution engine is [Temporal](https://temporal.io), a 2019 fork of Cadence, the engine its founders built at Uber after working on AWS's Simple Workflow Service. The lineage shows: it's mature, open source, and used by many large companies.

For example, here's a simple workflow in Temporal:

```python
from datetime import timedelta
from temporalio import workflow
from temporalio.common import RetryPolicy


@workflow.defn
class OrderWorkflow:
    @workflow.run
    async def run(self, order: Order) -> OrderResult:
        opts = dict(
            start_to_close_timeout=timedelta(minutes=5),
            retry_policy=RetryPolicy(maximum_attempts=3),
        )

        payment = await workflow.execute_activity(process_payment, order, **opts)
        if not payment.success:
            return OrderResult(success=False, error="Payment failed")

        inventory = await workflow.execute_activity(reserve_inventory, order, **opts)
        if not inventory.success:
            await workflow.execute_activity(refund_payment, order, **opts)
            return OrderResult(success=False, error="Inventory reservation failed")

        await workflow.execute_activity(ship_order, order, **opts)
        await workflow.execute_activity(send_confirmation_email, order, **opts)
        return OrderResult(success=True)
```

If this looks a lot like the single-server orchestration we saw earlier, that's because it is! The big difference is how this code is run, and it's worth understanding in some detail because it'll help you understand what's actually going on here.

#### How Durable Execution Works

Almost all durable execution engines operate the same way but we'll use Temporal as an example. Temporal builds everything from two pieces: a `Workflow` is the high-level flow of your system, and an `Activity` is one step in that flow. Picture the `Workflow` as the recipe (the ordered steps and the decisions between them), and the `Activities` as the individual cooking actions that actually touch the outside world, like calling a service, charging a card, or sending an email.

Each piece carries one obligation. `Workflow` code must be _deterministic_: given the same inputs and history, it always makes the same decisions. The TypeScript SDK sandboxes the runtime to help enforce this, so timestamps and random numbers replay consistently, and anything genuinely nondeterministic, like a network call or a database read, belongs in an `Activity`. `Activities`, in turn, need to be _idempotent_: safe to attempt more than once. Temporal won't retry an `Activity` that reported success, but a crash can leave the engine unsure whether one finished, and in that gray zone it retries. Idempotency makes that retry harmless.

Why determinism? Because recovery works by _replay_. Every `Activity` result is recorded into a history database, and if a workflow runner crashes, another runner re-executes the `Workflow` function from the top. Every time the replay hits an `Activity` that already ran, the history hands back the recorded result instead of running it again. Because the code is deterministic and no `Activities` re-fire, replay is side-effect free, and execution lands exactly where it left off.

Let's run our order through a crash to make that concrete:

1. `myWorkflow` starts. `processPayment` runs and its result lands in history.
2. `reserveInventory` runs and its result lands in history.
3. The server executing the workflow dies.
4. A new worker picks up the workflow and re-executes `myWorkflow` from the top. At `processPayment` the history already holds a result, so the engine returns it without calling the payment service again. Same at `reserveInventory`.
5. The replay reaches `shipOrder`, finds nothing in history, and execution continues live from the exact point the crash interrupted.

The customer was charged once, the inventory was reserved once, and none of the business code had to know a crash happened.

A typical Temporal deployment has a lot in common with the event-driven choreography we just covered:

1. **Temporal Server**: The bookkeeper. It hands out tasks, tracks timeouts, and records progress. It never runs your code.
2. **History Database**: Append-only log of all workflow decisions and `Activity` results
3. **Worker Pools**: Processes you run that host your code. Workflow workers run the `Workflow` function to decide what happens next, and activity workers execute the `Activities`. (One process can host both; teams often split them for isolation.)

![(Simplified) Temporal Deployment](assets/pX570jgoosk8.3lye-iqdmbvjd.svg)

The division of labor trips people up, so let's be concrete. When `myWorkflow` hits `await processPayment(input)`, the workflow worker doesn't call the payment service itself. It tells the Temporal Server "schedule this `Activity`", and the server queues the task for an activity worker, which makes the actual call and reports the result back. The workflow worker then picks the workflow up where the recorded history ends and decides the next step. The big difference from choreography is that the flow lives _explicitly_ in one piece of code, rather than implicitly in which workers consume which topics.

`Workflows` can also use _signals_ to wait for external events. For example, if you're waiting for a human to pick up an order, your workflow can wait for a signal that the human has picked up the order before continuing. Most durable execution engines provide a way to wait for signals that is more efficient and lower-latency than polling. While it waits, the workflow isn't holding a thread or burning CPU. The engine persists its state and frees the worker to do other work, then rehydrates the workflow when the signal arrives. That's how a workflow can "wait" 30 days for a signature without costing you anything in the meantime.

#### Managed Workflow Systems

Managed workflow systems take a more declarative approach. Instead of writing code that looks like regular programming, you describe the workflow as a state machine or DAG (directed acyclic graph) in JSON, YAML, or a specialized DSL, and the engine runs it. The most popular are [AWS Step Functions](https://aws.amazon.com/step-functions/) and [Google Cloud Workflows](https://cloud.google.com/workflows).

Here's the same order fulfillment workflow in AWS Step Functions:

```json
{
  "Comment": "Order fulfillment workflow",
  "StartAt": "ProcessPayment",
  "States": {
    "ProcessPayment": {
      "Type": "Task",
      "Resource": "arn:aws:lambda:us-east-1:123456789012:function:processPayment",
      "Next": "CheckPaymentResult",
      "Catch": [
        {
          "ErrorEquals": ["States.TaskFailed"],
          "Next": "PaymentFailed"
        }
      ]
    },
    "CheckPaymentResult": {
      "Type": "Choice",
      "Choices": [
        {
          "Variable": "$.paymentResult.success",
          "BooleanEquals": true,
          "Next": "ReserveInventory"
        }
      ],
      "Default": "PaymentFailed"
    },
    /** More and more lines of ugly, declarative JSON ... **/
  }
}
```

Ugly but functional! In practice, if you're in an AWS shop you'd rarely hand-write this: tools like the [AWS CDK](https://docs.aws.amazon.com/step-functions/latest/dg/tutorial-lambda-state-machine-cdk.html) generate the same state machine from real code. So go easy on the "ugly JSON" complaint, especially at Amazon, where your interviewer probably writes CDK and may hear it as a gap in your AWS knowledge. The deeper limitation isn't the syntax, it's that your logic still has to fit the state machine model, however you author it.

Under the covers the managed workflow systems are doing the same thing as the durable execution engines: they are orchestrating a workflow, calling activities, and recording progress in such a way that they can be resumed in the case of failures.

The declarative approach has real advantages, the biggest being that workflows can be visualized as diagrams, which makes for a much nicer UI. The cost is expressiveness: you may find yourself writing a lot of custom code to squeeze your logic into the declarative model.

Ultimately, the decision to use a declarative workflow system versus a more imperative, code-driven approach depends largely on the preferences of the team and rarely is a point of debate in a system design interview. Both can be made to work for similar purposes.

#### Implementations

Both approaches provide **durable execution** so your workflow's state persists across failures, restarts, and even code deployments. The recovery mechanics differ: engines like Temporal rebuild a workflow's state by replaying your code against the recorded history, while managed systems like Step Functions track the state machine's position server-side and simply continue from it. Either way, you can write logic very similar to the single-server orchestration we saw earlier, but with the added guarantees of fault-tolerance, scalability, and observability.

**[Temporal](https://temporal.io)** is the most powerful open-source option. Workflows can wait for days or months, survive crashes, and keep a complete history of every decision they make. Because workflows are just code, you get loops, conditionals, and complex branching for free. The catch is you have to operate it (or buy [Temporal Cloud](https://temporal.io/cloud)).

**[AWS Step Functions](https://aws.amazon.com/step-functions/)** is the managed, serverless counterpart. You define workflows as state machines in JSON, which is less expressive than code, but there are no clusters to run. Its standard workflows cap execution duration at one year and payloads between states at 256KB.

**[Durable Functions](https://docs.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-overview)** (Azure) and **[Google Cloud Workflows](https://cloud.google.com/workflows)** provide similar cloud-native options. They're easier to operate than Temporal but less flexible.

**[Apache Airflow](https://airflow.apache.org/)** excels at scheduled batch workflows but wasn't designed for event-driven, long-running processes. Its DAGs are defined in Python code rather than declarative JSON, and it's great for ETL (extract-transform-load) data pipelines, less suitable for user-facing workflows.

Newer entrants like [DBOS](https://www.dbos.dev/) (durable execution layered on Postgres), Hatchet, and Netflix's [Conductor](https://conductor-oss.org/) (JSON-defined workflows) come up occasionally and are fine to name-drop if asked. Temporal and Step Functions still cover the vast majority of interviews.

For interviews, the specific pick matters less than you'd think. These tools are nearly interchangeable in a design discussion, and what gets you marked down isn't the choice, it's not understanding how the one you chose works. Pick one, know its recovery model and its limits, and be ready to say why it fits your problem.

## When to Use in Interviews

Workflow systems shine in specific scenarios. Don't force them into every design; recognize when their benefits outweigh the complexity. The topic shows up at every level, but the depth expected scales with seniority: for mid-level candidates, spotting that a problem needs a workflow engine and naming one is usually enough, while senior and staff candidates should expect to defend the choice, walk through failure handling and compensation, and field the deep dives below.

### Common interview scenarios

Workflows often show up when there is a _state machine_ or a _stateful_ process in the design. If you find a sequence of steps that require a flow chart, there's a good chance you should be using a workflow system to design the system around it.

A couple examples:

**Payment Systems**: In [Payment Systems](https://www.hellointerview.com/learn/system-design/problem-breakdowns/payment-system) or systems that engage with them (like e-commerce systems), there's frequently a lot of state and a strong need to be able to handle failures gracefully. You don't want a user to end up with a charge for a product they didn't receive!

**Human-in-the-Loop Workflows**: In products like [Uber](https://www.hellointerview.com/learn/system-design/problem-breakdowns/uber), there are a bunch of places where the user is waiting on a human to complete a task. When a user requests a driver, for instance, the driver has to accept the ride. These make for great workflow candidates.

![Workflow in an Interview](assets/vfagjPUGOsCs.0cky2b3h6sl29.svg)

In your interview, listen for phrases like "if step X fails, we need to undo step Y" or "we need to ensure all steps complete or none do." That's a clear signal for workflows.

### When NOT to use it in an interview

Most CRUD operations, simple request/response APIs, and single-service operations don't need workflows. Don't overcomplicate:

**Simple async processing**: If you just need to resize an image or send an email, use a message queue. Workflows are overkill for single-step operations.

**Synchronous operations**: If the client waits for the response, or there is a lot of sensitivity around latency, you probably don't need (or can't use) a workflow. Save them for truly async, multi-step processes.

**High-frequency, low-value operations**: Workflows add overhead. Every activity costs round trips through the engine plus a handful of history writes, so for millions of simple operations the cost and complexity aren't justified.

> In interviews, demonstrate maturity by starting simple. Only introduce workflows when you identify specific problems they solve: partial failure handling, long-running processes, complex orchestration, or audit requirements. Show you understand the tradeoffs.

## Common Deep Dives

Interviewers often probe specific challenges with workflow systems, and a few come up again and again.

### "What happens if the process running your saga crashes partway through?"

This is the failure mode a saga has to get right. Say you've charged the payment and reserved the inventory, and the process dies before it ships. When it comes back, what does it actually know? If you were only tracking progress in memory, the answer is nothing, and now you can't tell whether to push forward, retry the last step, or run compensations to unwind what already happened.

The fix is durable progress. You record which steps have completed to a store that survives the crash, so on restart the coordinator reads that record and knows exactly where it left off. From there it either resumes forward or fires the compensations to roll back. Because a recovering coordinator might re-run a step it isn't sure finished, those steps and their compensations need to be idempotent (more on that in the exactly-once deep dive below).

This durable bookkeeping is exactly what a workflow engine gives you for free. It records every completed step in history and resumes the saga on a new worker after a crash, so you get crash-safe progress without hand-rolling the checkpointing yourself.

### "How will you handle updates to the workflow?"

The interviewer asks: "You have 10,000 running workflows for loan approvals. You need to add a new compliance check. How do you update the workflow without breaking existing executions?"

The challenge is that workflows can run for days or weeks. You can't just deploy new code and expect running workflows to handle it correctly. If a workflow started with 5 steps and you deploy a version with 6 steps, what happens when it resumes?

Workflow versioning and workflow migrations are the two main approaches to this.

#### Workflow Versioning

In workflow versioning, we simply create a new version of the workflow code and deploy it separately. Old workflows will continue to run with the old version of the code, and new workflows will run with the new version of the code.

This is the simplest approach but it's not always feasible. If you need the change to take place immediately, you can't wait for all the legacy workflows to complete.

#### Workflow Migrations

Workflow migrations are a more complex approach: you update the workflow definition in place so that running executions can pick up the change.

Declarative workflow systems give you less migration to do, but also less control. In AWS Step Functions, a running execution is pinned to the definition it started with, so updating the state machine only affects new executions. If in-flight executions genuinely need the new step, you stop and restart them, or model the branch into the definition ahead of time.

With durable execution engines, you'll often use a "patch" to decide _deterministically_ which path a given workflow should take. The `patched()` call returns true for new executions (and for in-flight ones that reach this point for the first time), so they run the new behavior. Executions whose recorded history already extends past this point from running the old code return false and stay on the legacy behavior. That way a single deploy can serve both old and new workflows without breaking replay.

```python
if workflow.patched("change-behavior"):
    await workflow.execute_activity(new_behavior)      # new executions take this path
else:
    await workflow.execute_activity(legacy_behavior)   # workflows that ran before the patch stay here
```

### "How do we keep the workflow state size in check?"

When using a durable execution engine like Temporal, the entire history of the workflow execution needs to be persisted. When a worker crashes, the workflow is replayed from the beginning, using the results in the history of previous activity invocations instead of re-running the activities. This means your workflow state can grow very large very quickly, and some interviewers like to poke on this.

There's a few aspects of the solution: first, we should try to minimize the size of the activity input and results. If you can pass an identifier which can be looked up in a database or external system rather than a huge payload, you can do that.

Second, we can periodically snapshot a long-running workflow and hand off to a fresh copy of itself. Temporal calls this "Continue-as-New". Instead of dragging the full event history along, you capture the workflow's current state, start a new run with an empty history, and seed it with just that state so it picks up right where the old one left off. The new run starts at the current position, not back at step 1. This is the standard fix for workflows that loop for a long time or rack up huge histories, like a per-user workflow that keeps processing events for months.

### "How do we deal with external events?"

The interviewer asks: "Your workflow needs to wait for a customer to sign documents. They might take 5 minutes or 5 days. How do you handle this efficiently?"

Workflows excel at waiting without consuming resources, using signals for external events. Here's the document-signing flow in Temporal's TypeScript SDK:

```python
from datetime import timedelta
from temporalio import workflow

# send_for_signature, send_reminder, etc. are activities


@workflow.defn
class DocumentSigningWorkflow:
    def __init__(self) -> None:
        self.signature: SignatureData | None = None

    @workflow.signal
    def document_signed(self, data: SignatureData) -> None:
        self.signature = data

    @workflow.run
    async def run(self, doc_id: str) -> None:
        await workflow.execute_activity(send_for_signature, doc_id)

        # Wait up to 30 days for the signature
        signed = await workflow.wait_condition(
            lambda: self.signature is not None, timeout=timedelta(days=30)
        )
        if not signed:
            await workflow.execute_activity(send_reminder, doc_id)

            # One more week, then give up
            signed = await workflow.wait_condition(
                lambda: self.signature is not None, timeout=timedelta(days=7)
            )
            if not signed:
                await workflow.execute_activity(cancel_document, doc_id)
                return

        await workflow.execute_activity(process_signature, self.signature)
```

External systems deliver signals through the workflow engine's API. When the signing service's webhook fires, the handler calls the engine with the workflow's ID, and the engine wakes the right execution. In the meantime the waiting workflow holds no thread and no worker memory, just persisted state and a durable timer. This pattern handles human tasks, webhook callbacks, and integration with external systems.

### "How can we ensure X step runs exactly once?"

Most workflow systems provide a way to ensure an activity runs _exactly once_ ... for a very specific definition of "run". If the activity finishes successfully, but its success report never reaches the workflow engine, the engine will retry the activity. This might be a bad thing if the activity is a refund or an email send.

The solution is to make the activity **idempotent**. This means that the activity can be called multiple times with the same inputs and get the same result. Storing off a key to a database (e.g. the idempotency key of the email) and then checking if it exists before performing the irreversible action is a common pattern to accomplish this.

Sharp readers will notice the check and the action still aren't atomic: the process can die after sending the email but before recording the key. You can't close that window completely, but you can shrink it by recording state on both sides of the action, marking the key IN_PROGRESS before and COMPLETED after. A retry that finds COMPLETED skips the action, a retry that finds nothing proceeds, and the rare IN_PROGRESS case is the only one that needs real care: park it for reconciliation (e.g. ask the email provider what it received) rather than blindly re-firing.

The precise version of the guarantee is that attempts are at-least-once, and it's the _effect_ that's exactly-once, because the idempotency check makes repeat attempts harmless. (True exactly-once _delivery_ is impossible across a network, which is exactly why we lean on idempotency.) None of this means you should keep side effects out of activities. Charging a card or sending an email is a perfectly good activity, and idempotency makes those side effects safe to retry.

## Conclusion

Workflow systems are a perfect fit for hairy state machines that are otherwise difficult to get right. They allow you to build reliable distributed systems by centralizing state management, retry logic, and error handling in a purpose-built engine. This lets us write business logic that reads like business requirements, not infrastructure gymnastics.

Most of the skill here is recognizing when you're manually building what a workflow engine provides: state persistence across failures, orchestration of multiple services, handling of long-running processes, and automatic retries with compensation. If you find yourself implementing distributed sagas by hand or building state machines in Redis, it's time to consider a workflow system.

Be ready to discuss the tradeoffs. Yes, you're adding operational complexity with another distributed system to manage. Yes, there's a learning curve for developers. But for the right problems, it's the difference between an oncall rotation that dreads stuck orders and one that reads the workflow history and moves on.

Answer the question below to find your gaps.

Get a quick-reference sheet for this topic, perfect for last-minute review.

## 🧪 Practice Questions

> Test yourself before an interview. Each question opens to show its answer. The level tag shows who is usually expected to answer it.

### 🧱 Fundamentals: Steps, Undo and Durable Progress

<details>
<summary><strong>Q1 · Mid</strong> · One API server charges payment, reserves inventory, creates a label and sends an email, in order. What goes wrong?</summary>

There are two problems. First, **crashes**: if the server dies after charging but before reserving, it has no memory of what happened on restart. Second, **callback routing**: the payment gateway answers minutes later with a webhook, and behind a load balancer that call can land on a different host that knows nothing about the order. Persisting state after each step helps, but you still hand-build the poller, locking and retry logic, and you still have no **compensation** (refund if inventory fails).

</details>

<details>
<summary><strong>Q2 · Mid</strong> · What is a saga, and why not use one big distributed transaction?</summary>

A **saga** is a sequence of local steps, each with a matching **compensating action** that undoes it. If a later step fails, you walk backwards firing compensations. A single distributed transaction (such as two-phase commit) holds locks on every participant while the slowest one decides, a stalled coordinator stalls everyone, and external systems like a payment gateway do not speak your transaction protocol. Sagas guarantee that whatever happened can be undone, not that all steps happen atomically.

</details>

<details>
<summary><strong>Q3 · Mid</strong> · What is a compensating action, and how is it different from a database rollback?</summary>

A compensating action is a **new forward step that cancels the business effect** of an earlier one. A rollback discards uncommitted changes as if they never happened. A saga step has already committed, and other users may have seen it, so you cannot erase it. For example, the compensation for a card charge is a refund: the customer's statement shows both. Some steps cannot be compensated at all, such as a sent email, so you schedule them last.

</details>

<details>
<summary><strong>Q4 · Mid</strong> · What is the difference between choreography and orchestration?</summary>

In **choreography** there is no coordinator. Each worker reacts to events and emits new ones, so the flow emerges from the reactions. It suits independent services and mid-complexity workflows. In **orchestration** one coordinator owns the flow and tells workers what to do. It suits very complex workflows that need central control and visibility.

</details>

<details>
<summary><strong>Q5 · Mid</strong> · In a durable execution engine like Temporal, what is a Workflow and what is an Activity?</summary>

The **Workflow** is the plan: the order of steps and the decisions between them. An **Activity** is one step that touches the outside world, such as charging a card or sending an email. The engine records every Activity result, so after a crash it can rebuild the Workflow's progress by replaying its code. That is why Workflow code must be **deterministic** (no direct network calls, clock reads or random numbers outside the SDK's helpers), and Activities must be **idempotent**, because they can be retried.

</details>

### ⚖️ Saga Trade-offs

<details>
<summary><strong>Q6 · Senior</strong> · What is the cost of a saga, and what can go wrong in the undo path?</summary>

Each step commits on its own, so there is a window of inconsistency. Right after the charge, the customer has paid for an order that has not shipped, so you keep the order in a `pending` state. Compensations can fail like any step. A refund can fail like a charge, so compensations need their own **retries and idempotency**, plus a human escape hatch for the ones that still fail.

</details>

<details>
<summary><strong>Q7 · Senior</strong> · In what order should you put the steps of a saga?</summary>

Put **compensable** steps first, then the **pivot**, then **retryable** steps. The pivot is the point of no return: once it succeeds, the saga must finish rather than undo. Everything after it must be able to succeed on retry. For an order, reserve inventory and authorize payment first, because both can be undone. Capture the payment or ship as the pivot. Send the confirmation email after it, because an email cannot be unsent but can be retried safely.

</details>

<details>
<summary><strong>Q8 · Staff</strong> · Sagas give up isolation. What anomalies does that cause, and how do you limit them?</summary>

Other transactions see the saga's intermediate state, because each step commits on its own. Typical anomalies are **lost updates** (two sagas overwrite each other), **dirty reads** (reading a change that is later compensated) and **fuzzy reads** (two steps of one saga read different values). Common countermeasures:

- A **semantic lock**: a `PENDING` status that tells other requests the record is mid-saga.
- **Commutative updates**, such as debit and credit, which give the same result in any order.
- **Rereading** a value before you update it, and restarting the step if it changed.

</details>

### 🎭 Choreography and Orchestration

<details>
<summary><strong>Q9 · Senior</strong> · Describe event-driven choreography for an order. What does it give you and where does it hurt?</summary>

An "OrderPlaced" event goes to a durable log such as Kafka. The payment worker emits "PaymentCharged" or "PaymentFailed", the inventory worker reacts and emits its own events. Compensation flows backwards, for example the payment worker subscribes to "InventoryFailed" and issues the refund. You get **fault tolerance** (a consumer group resumes from the last committed position, so workers must be idempotent), scalability up to the partition count, and an **audit trail**. It hurts because no single place knows the whole flow. Inserting a step in the middle changes event contracts across workers, and tracing a failure needs custom tooling.

</details>

<details>
<summary><strong>Q10 · Senior</strong> · The inventory service updates its database and then publishes "InventoryReserved". It crashes between the two. What happens, and how do you prevent it?</summary>

The reservation is saved but the event is never sent, so the saga stalls. Publishing first has the opposite bug: an event for a change that never committed. A database and a broker cannot share one transaction. The standard fix is the **transactional outbox**: write the reservation and an outbox row in the same local transaction, and a relay publishes outbox rows to the log. Delivery becomes at-least-once, so consumers deduplicate by event ID.

</details>

<details>
<summary><strong>Q11 · Senior</strong> · You choose Temporal. How does it survive a worker crash without charging the customer twice?</summary>

Temporal records every **Activity** result in a history database. When a runner dies, another re-executes the `Workflow` function from the top. At each Activity already in history, the engine returns the recorded result instead of calling the service again. When replay reaches a step with no history, execution continues live. This only works because Workflow code is **deterministic** (network and database calls belong in Activities) and Activities are **idempotent**, since a crash can leave it unclear whether one finished.

</details>

<details>
<summary><strong>Q12 · Senior</strong> · In a Temporal deployment, what do the server, workers and history database each do?</summary>

The **Temporal Server** is the bookkeeper: it hands out tasks, tracks timeouts and records progress, and never runs your code. The **history database** is the append-only log of workflow decisions and Activity results. **Worker pools** host your code: workflow workers run the Workflow function to decide the next step, and activity workers run the Activities. The workflow worker does not call the payment service itself. It asks the server to schedule the Activity, and an activity worker makes the call and reports back.

</details>

<details>
<summary><strong>Q13 · Staff</strong> · Temporal or AWS Step Functions? How would you decide in an interview?</summary>

Both give durable execution, and the interviewer cares more that you understand how your choice recovers. **Temporal** is open source and workflows are code, so loops and branching come free, and it can wait days or months, but you operate it or buy Temporal Cloud. **Step Functions** is managed and serverless with state machines you can visualize. It is less expressive, and Standard workflows cap execution at one year, input and output per state at 256 KiB, and history at 25,000 events. Temporal rebuilds state by replaying code against history, while Step Functions tracks the state machine position server-side. Pick on team preference and say why.

</details>

### 🔧 Running Workflows in Production

<details>
<summary><strong>Q14 · Staff</strong> · You have 10,000 running loan workflows and must add a compliance check. How do you deploy it?</summary>

Workflows can run for days, so a new version must not break resumed executions. **Versioning** deploys the new workflow separately: old executions finish on old code and new ones use new code. It is simple but you cannot wait for legacy runs if the change is urgent. **Migration** updates in place. In Temporal you use a `patched()` check so new executions and in-flight ones reaching that point take the new path, while histories already past it keep the old path. In Step Functions a running execution is pinned to its starting definition, so you restart in-flight runs if they need the change.

</details>

<details>
<summary><strong>Q15 · Staff</strong> · A long-lived workflow's history keeps growing. Why is that a problem and what do you do?</summary>

Recovery replays the workflow from the beginning against its history, so a large history means slow replay and heavy storage, and Temporal caps an execution's history at 51,200 events or 50 MB, with a warning at 10,240 events or 10 MB. First, keep activity inputs and results small, and pass identifiers instead of huge payloads. Second, use **Continue-as-New**: capture current state, start a new run with the same workflow ID and an empty history seeded with that state, and carry on. It is the standard fix for loops that run for months, like a per-user workflow.

</details>

<details>
<summary><strong>Q16 · Senior</strong> · A workflow must wait up to 30 days for a customer to sign a document. How do you build that without wasting resources?</summary>

Use **signals** and durable timers. The workflow sends the document, then waits for a "document signed" signal with a 30-day timeout. The signing service's webhook calls the engine with the workflow ID, and the engine wakes that execution. While waiting, the workflow holds no thread or worker memory, only persisted state. If the timeout hits, send a reminder, wait another week, then cancel. This beats polling and handles human tasks and webhook callbacks.

</details>

<details>
<summary><strong>Q17 · Staff</strong> · How do you make sure the refund step runs exactly once?</summary>

You cannot get exactly-once delivery across a network. The engine is **at-least-once**: if the activity succeeds but its success report is lost, it retries, and Temporal's default activity retry policy has no attempt limit. So make the effect exactly-once with an **idempotency key** for the refund: check it before the irreversible action and skip if it is already recorded. The check and the action are not atomic, so mark the key `IN_PROGRESS` before and `COMPLETED` after. A retry that finds `COMPLETED` skips, one that finds nothing proceeds, and `IN_PROGRESS` is parked for reconciliation, such as asking the provider what it received. Better still, pass the key to a provider that deduplicates on it.

</details>

### 🧭 Judgment

<details>
<summary><strong>Q18 · Mid</strong> · When should you not use a workflow engine?</summary>

Skip it for **simple async work** like resizing an image or sending an email, where a message queue is enough. Skip it for **synchronous** paths where the client waits and latency matters. Skip it for **high-frequency, low-value operations**, because each activity costs round trips through the engine plus history writes. Start simple and introduce a workflow when you hit partial failures, long-running processes, complex orchestration or audit needs.

</details>

<details>
<summary><strong>Q19 · Staff</strong> · The coordinator of your hand-built saga crashes after the payment and inventory steps. Walk me through recovery.</summary>

If progress was only in memory, the restarted coordinator cannot tell whether to retry, push forward or compensate. So record each completed step in a **durable store** that survives crashes. On restart it reads the record, then either resumes forward or fires compensations to roll back. It may re-run a step it is unsure finished, so steps and compensations must be idempotent. A workflow engine does this bookkeeping for you by recording every completed step and resuming on a new worker.

</details>

### 🪤 Spot the Mistake

Each claim below is commonly repeated about sagas and workflows, and each is wrong or simplified too far. Decide what is off before you open the answer.

<details>
<summary><strong>M1</strong> · "A saga is just a distributed ACID transaction spread out over time."</summary>

A saga has no **isolation**. Each step commits on its own, so other requests can read and change data mid-saga, which causes lost updates and dirty reads. It is also atomic only in the business sense: failures are undone by compensations you write, not rolled back by the database. You add countermeasures such as a `PENDING` semantic lock.

</details>

<details>
<summary><strong>M2</strong> · "Compensation restores the system to the state it was in before the saga started."</summary>

It cancels the **business effect** of the steps that ran. It does not restore old data, which could overwrite changes other requests made in between. A refund leaves both the charge and the refund on the statement, a cancelled flight may carry a fee, and a sent email stays sent. Compensations can also fail, so they need retries and idempotency.

</details>

<details>
<summary><strong>M3</strong> · "A workflow engine runs each activity exactly once, so activities don't need to be idempotent."</summary>

Activity attempts are **at-least-once**. If a worker finishes a refund but crashes before reporting it, the engine retries, and Temporal's default retry policy retries without limit. What the engine guarantees is that a completed result is recorded and never re-run during replay. Exactly-once effects still need an idempotency key.

</details>

<details>
<summary><strong>M4</strong> · "Choreography decouples services, because no service calls another directly."</summary>

The services are still coupled, through **event contracts** instead of calls. No single place shows the whole flow, inserting a step changes what neighbouring services emit and consume, and participants can end up depending on each other in a cycle. That is why the hairiest workflows move to an orchestrator.

</details>

### 📖 Sources

- Microsoft Azure Architecture Center, [Saga distributed transactions pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/saga). Compensable, pivot and retryable steps, saga data anomalies and countermeasures, and choreography versus orchestration.
- Microsoft Azure Architecture Center, [Compensating Transaction pattern](https://learn.microsoft.com/en-us/azure/architecture/patterns/compensating-transaction). Why compensation is not a restore, why it can fail, and points of no return.
- Chris Richardson, [Pattern: Saga](https://microservices.io/patterns/data/saga.html). Why 2PC is not an option across services, lack of isolation, and the need to update a database and publish an event atomically.
- Temporal, [Retry Policies](https://docs.temporal.io/encyclopedia/retry-policies), [Workflow Execution limits](https://docs.temporal.io/workflow-execution/limits), [Continue-As-New](https://docs.temporal.io/workflow-execution/continue-as-new) and [Workflow Definition](https://docs.temporal.io/workflow-definition). Default unlimited activity retries, the 51,200-event and 50 MB history limit, Continue-As-New and determinism.
- AWS, [Step Functions service quotas](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html). The one-year execution limit, 256 KiB state payloads and 25,000-event history for Standard workflows.
