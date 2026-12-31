#!/usr/bin/env bash
# Put this beside WebwayPlugin.java, then run: bash build-plugin.sh
set -e
cd "$(dirname "$0")"
command -v mvn >/dev/null || { sudo apt-get update; sudo apt-get install -y maven; }
mkdir -p mc/src/main/java/ufc/webway mc/src/main/resources
cp WebwayPlugin.java mc/src/main/java/ufc/webway/
cat > mc/src/main/resources/plugin.yml <<'YML'
name: UFCWebway
version: 0.1.0
main: ufc.webway.WebwayPlugin
api-version: '1.16'
depend: [Vault]
commands:
  webway:
    description: Link your account or check your money
    usage: /webway link
YML
printf 'url: "http://127.0.0.1:8787"\ntoken: ""\n' > mc/src/main/resources/config.yml
cat > mc/pom.xml <<'XML'
<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>ufc</groupId><artifactId>webway</artifactId><version>0.1.0</version>
  <properties>
    <maven.compiler.release>11</maven.compiler.release>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>
  <repositories>
    <repository><id>paper</id><url>https://repo.papermc.io/repository/maven-public/</url></repository>
    <repository><id>jitpack</id><url>https://jitpack.io</url></repository>
  </repositories>
  <dependencies>
    <dependency><groupId>com.destroystokyo.paper</groupId><artifactId>paper-api</artifactId>
      <version>1.16.5-R0.1-SNAPSHOT</version><scope>provided</scope></dependency>
    <dependency><groupId>com.github.MilkBowl</groupId><artifactId>VaultAPI</artifactId>
      <version>1.7</version><scope>provided</scope>
      <exclusions><exclusion><groupId>*</groupId><artifactId>*</artifactId></exclusion></exclusions></dependency>
  </dependencies>
  <build><plugins><plugin>
    <groupId>org.apache.maven.plugins</groupId><artifactId>maven-compiler-plugin</artifactId><version>3.13.0</version>
  </plugin></plugins></build>
</project>
XML
mvn -q -f mc/pom.xml clean package
cp mc/target/webway-0.1.0.jar UFCWebway.jar
echo "Built UFCWebway.jar"
