pluginManagement {
    repositories {
        google()
        // Google's copy of Maven Central first: repo.maven.apache.org rate-limits
        // CI runners (429 Too Many Requests).
        maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        // Google's copy of Maven Central first: repo.maven.apache.org rate-limits
        // CI runners (429 Too Many Requests).
        maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }
        mavenCentral()
        maven { url = uri("https://jitpack.io") }
    }
}

rootProject.name = "classroom-teacher"
include(":app")
