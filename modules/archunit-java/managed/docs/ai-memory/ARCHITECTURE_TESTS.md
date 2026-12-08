# Architecture tests (Java)

`src/test/java/harness/architecture/CleanArchitectureTest.java` checks the
production classes under the root package set in
`src/test/resources/harness-archunit.properties`.

## Add the test dependencies

The kit does not edit your build file. Maven:

```xml
<dependency>
  <groupId>com.tngtech.archunit</groupId>
  <artifactId>archunit</artifactId>
  <version>1.5.1</version>
  <scope>test</scope>
</dependency>
<dependency>
  <groupId>org.junit.jupiter</groupId>
  <artifactId>junit-jupiter</artifactId>
  <version>5.13.4</version>
  <scope>test</scope>
</dependency>
```

Gradle. It does not pass `-D` options to tests, so forward the two properties:

```groovy
testImplementation 'com.tngtech.archunit:archunit:1.5.1'
testImplementation 'org.junit.jupiter:junit-jupiter:5.13.4'
testRuntimeOnly 'org.junit.platform:junit-platform-launcher'

test {
    useJUnitPlatform()
    ['harness.archunit.store', 'harness.archunit.rootPackage'].each {
        if (System.getProperty(it) != null) systemProperty it, System.getProperty(it)
    }
}
```

## Package names

The layers are the direct sub-packages of the root package:

| Package | May depend on |
|---|---|
| `<root>.domain` | `domain`, the JDK |
| `<root>.application`, `<root>.usecase` | `application`, `usecase`, `domain`, the JDK |
| `<root>.adapter`, `<root>.infrastructure`, `<root>.web` | anything |

So inner layers never reach outer ones. In addition, the direct sub-packages of
the root must not depend on each other in a cycle. A layer under another name or
deeper in the tree is not checked, and there is no list of allowed libraries: an
annotation from a framework in `domain` is a violation.

In a build with several modules, each module that has this test needs its own
copy; the kit installs one, in the repository root.

## Existing violations

Without a violation store every violation fails the build. To accept the current
ones and fail only on new ones:

```sh
mvn test -Dharness.archunit.store=freeze
```

Commit `src/test/archunit/violation-store`. The ratchet module watches it: new
lines need the repository owner's approval (see `RATCHET.md`). Record why in
`TECH_DEBT.md` and put its id in `.harness/ratchet.json` as `debt`.

A normal test run never writes the store. After fixing violations, drop them
from it:

```sh
mvn test -Dharness.archunit.store=shrink
```

Use `freeze` only to accept new violations. It rewrites the line numbers of old
ones too, which the ratchet counts as new lines. A cycle is stored as one entry
with its dependencies, so changing a frozen cycle can make it count as new.
