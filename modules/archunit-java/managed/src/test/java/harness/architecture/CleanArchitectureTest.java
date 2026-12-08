// Installed by harness-kit, module archunit-java. This is a managed file: local
// edits are reported as drift. See docs/ai-memory/ARCHITECTURE_TESTS.md.
package harness.architecture;

import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import static com.tngtech.archunit.library.dependencies.SlicesRuleDefinition.slices;
import static org.junit.jupiter.api.Assertions.fail;

import com.tngtech.archunit.ArchConfiguration;
import com.tngtech.archunit.base.DescribedPredicate;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.lang.ArchRule;
import com.tngtech.archunit.library.freeze.FreezingArchRule;
import com.tngtech.archunit.library.freeze.TextFileBasedViolationStore;
import com.tngtech.archunit.library.freeze.ViolationStore;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.List;
import java.util.Properties;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

class CleanArchitectureTest {

    /** Relative to the directory the tests run in, which is the module directory. */
    private static final String STORE_PATH = "src/test/archunit/violation-store";
    private static final String CONFIG = "harness-archunit.properties";
    private static final String ROOT_PROPERTY = "harness.archunit.rootPackage";
    private static final String STORE_PROPERTY = "harness.archunit.store";

    private enum Mode { CHECK, FREEZE, SHRINK }

    private static String root;
    private static JavaClasses production;

    @BeforeAll
    static void importProductionClasses() throws IOException {
        root = rootPackage();
        production = new ClassFileImporter()
                .withImportOption(ImportOption.Predefined.DO_NOT_INCLUDE_TESTS)
                .importPackages(root);
        if (production.isEmpty()) {
            fail("No production classes under \"" + root + "\". Set rootPackage in src/test/resources/" + CONFIG + ".");
        }
    }

    @Test
    void domainDependsOnlyOnDomainAndTheJdk() {
        check(classes().that().resideInAPackage(root + ".domain..")
                .should().onlyDependOnClassesThat(inPackagesOrJdk(root + ".domain.."))
                .as("domain depends only on domain and the JDK")
                .allowEmptyShould(true));
    }

    @Test
    void useCasesDependOnlyOnUseCasesDomainAndTheJdk() {
        check(classes().that().resideInAnyPackage(root + ".application..", root + ".usecase..")
                .should().onlyDependOnClassesThat(
                        inPackagesOrJdk(root + ".application..", root + ".usecase..", root + ".domain.."))
                .as("application and usecase depend only on application, usecase, domain and the JDK")
                .allowEmptyShould(true));
    }

    @Test
    void topLevelPackagesHaveNoCycles() {
        check(slices().matching(root + ".(*)..")
                .should().beFreeOfCycles()
                .as("top-level packages are free of cycles")
                .allowEmptyShould(true));
    }

    private static void check(ArchRule rule) {
        Mode mode = mode();
        BaselineStore store = new BaselineStore(mode);
        boolean frozen = mode == Mode.FREEZE;
        if (!frozen && new File(STORE_PATH, "stored.rules").isFile()) {
            store.initialize(new Properties());
            frozen = store.contains(rule);
        }
        if (!frozen) {
            rule.check(production);
            return;
        }
        if (mode == Mode.CHECK
                && Boolean.parseBoolean(ArchConfiguration.get().getPropertyOrDefault("freeze.refreeze", "false"))) {
            fail("freeze.refreeze=true would accept every violation. Unset it, or run with -D" + STORE_PROPERTY + "=freeze.");
        }
        FreezingArchRule.freeze(rule).persistIn(store).check(production);
    }

    private static Mode mode() {
        String value = System.getProperty(STORE_PROPERTY, "").trim();
        if (value.isEmpty()) {
            return Mode.CHECK;
        }
        if (value.equals("freeze")) {
            return Mode.FREEZE;
        }
        if (value.equals("shrink")) {
            return Mode.SHRINK;
        }
        return fail("-D" + STORE_PROPERTY + " must be freeze or shrink, not \"" + value + "\"");
    }

    private static String rootPackage() throws IOException {
        String value = System.getProperty(ROOT_PROPERTY, "").trim();
        if (!value.isEmpty()) {
            return value;
        }
        Properties config = new Properties();
        try (InputStream in = CleanArchitectureTest.class.getResourceAsStream("/" + CONFIG)) {
            if (in != null) {
                config.load(in);
            }
        }
        value = config.getProperty("rootPackage", "").trim();
        return value.isEmpty() ? fail("rootPackage is missing from src/test/resources/" + CONFIG) : value;
    }

    private static DescribedPredicate<JavaClass> inPackagesOrJdk(String... packages) {
        final DescribedPredicate<JavaClass> own = JavaClass.Predicates.resideInAnyPackage(packages);
        return new DescribedPredicate<JavaClass>("are in " + Arrays.toString(packages) + " or in the JDK") {
            @Override
            public boolean test(JavaClass type) {
                JavaClass base = type.getBaseComponentType();
                return own.test(base) || base.isPrimitive() || isJdkClass(base.getName());
            }
        };
    }

    private static boolean isJdkClass(String name) {
        try {
            // The parent of the application class loader sees the JDK and nothing on the class path.
            Class.forName(name, false, ClassLoader.getSystemClassLoader().getParent());
            return true;
        } catch (ClassNotFoundException | LinkageError e) {
            return false;
        }
    }

    /**
     * ArchUnit's text store pinned to this repository, so that an archunit.properties
     * file of the project cannot move it or make a normal test run write to it.
     */
    private static final class BaselineStore implements ViolationStore {
        private final TextFileBasedViolationStore files = new TextFileBasedViolationStore();
        private final Mode mode;

        BaselineStore(Mode mode) {
            this.mode = mode;
        }

        @Override
        public void initialize(Properties ignored) {
            Properties own = new Properties();
            own.setProperty("default.path", STORE_PATH);
            own.setProperty("default.allowStoreCreation", String.valueOf(mode == Mode.FREEZE));
            own.setProperty("default.allowStoreUpdate", String.valueOf(mode != Mode.CHECK));
            files.initialize(own);
        }

        @Override
        public boolean contains(ArchRule rule) {
            // Answering "no" makes ArchUnit record every current violation again.
            return mode != Mode.FREEZE && files.contains(rule);
        }

        @Override
        public void save(ArchRule rule, List<String> violations) {
            // A normal run never writes; fixed violations stay until a shrink run.
            // A rule without violations needs no entry.
            if (mode != Mode.CHECK && (!violations.isEmpty() || files.contains(rule))) {
                files.save(rule, violations);
            }
        }

        @Override
        public List<String> getViolations(ArchRule rule) {
            return files.getViolations(rule);
        }
    }
}
