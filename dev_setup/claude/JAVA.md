# Java and Gradle repos

Read this before any work in a repo with `build.gradle` or `settings.gradle`. The `java-pr-gate` skill runs the checks before every push and PR. GIT_WORKFLOW.md holds the branch and PR steps.

## Environment

- `JAVA_HOME` is Zulu 21 (`/Library/Java/JavaVirtualMachines/zulu-21.jdk`), and Java repos pin the IntelliJ SDK `zulu-21`.
- Integration tests use Testcontainers, so Rancher Desktop must be running before any Gradle test run, a PR review included (ENV.md).

## On each commit

Run `java-pr-gate` steps 1 and 2.

## Before each push and each PR

Run the `java-pr-gate` skill whenever `.java` or build files changed.
