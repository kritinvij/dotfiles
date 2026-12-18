# Java and Gradle repos

Read this before any work in a repo with `build.gradle` or `settings.gradle`. The `java-pr-gate` skill runs the checks before every push and PR. GIT_WORKFLOW.md holds the branch and PR steps.

## Environment

- `JAVA_HOME` is Zulu 21 (`/Library/Java/JavaVirtualMachines/zulu-21.jdk`), and Java repos pin the IntelliJ SDK `zulu-21`.
- Integration tests use Testcontainers, so start Rancher Desktop before any Gradle test run, a PR review included.

## On each commit

Run `./gradlew :<module>:compileJava :<module>:compileTestJava :<module>:spotlessCheck` for each changed module, plus the relevant test classes from GIT_WORKFLOW.md step 9 with `./gradlew :<module>:test --tests '<FullyQualifiedTestClass>'`. The `java-pr-gate` skill, step 1, says how to find the modules.

## Before each push and each PR

Run the `java-pr-gate` skill whenever `.java` or build files changed.
