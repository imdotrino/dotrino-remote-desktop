pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories { google(); mavenCentral() }
}
rootProject.name = "remote-desktop"
include(":app")
// La librería nativa del ecosistema (perfil, transporte, agente remoto, barra): el repo
// dotrino-native. CONVENCIONES §16.2: nada de eso se reimplementa en la app.
// Es el submódulo en ../native, como en Terminal; `-PdotrinoNative=<ruta>` fija otra copia.
val nativeDir = providers.gradleProperty("dotrinoNative").orNull ?: "../native/android"
check(file(nativeDir).resolve("settings.gradle.kts").exists()) { "dotrino-native not found at $nativeDir: git submodule update --init native" }
includeBuild(nativeDir)
