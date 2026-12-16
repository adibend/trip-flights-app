// The background-runner plugin links its JS engine as a local .aar, which the Android Gradle Plugin
// refuses inside a library ("Direct local .aar file dependencies are not supported when building an AAR").
// Fix: the plugin only compiles against the engine; the app module packages it (android/app/build.gradle).
const fs = require("fs");
const f = "node_modules/@capacitor/background-runner/android/build.gradle";
if (fs.existsSync(f)) {
  const s = fs.readFileSync(f, "utf8");
  const patched = s.replace("implementation files('src/main/libs/android-js-engine-release.aar')", "compileOnly files('src/main/libs/android-js-engine-release.aar')");
  if (patched !== s) fs.writeFileSync(f, patched);
  console.log(patched.includes("compileOnly files('src/main/libs/android-js-engine-release.aar')") ? "background-runner: engine is compileOnly" : "background-runner: pattern not found");
}
