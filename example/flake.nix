{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs?ref=nixos-unstable";
    bootstrap.url = "path:..";
  };

  outputs =
    { nixpkgs, bootstrap, ... }:
    assert bootstrap.lib.assertBootstrap {
      inherit nixpkgs;
      paths = "bootstrap-lix:{\"aarch64-darwin\":\"/nix/store/529wz1y539fm5rbpb1a3rz1vy36bh8g5-lix-static-arm64-apple-darwin-2.94.0\",\"aarch64-linux\":\"/nix/store/mj5kk8rvnvbx19n34xlqpg0xifmgyjfq-lix-static-aarch64-unknown-linux-musl-2.94.0\",\"x86_64-linux\":\"/nix/store/l130kyf4a7dzq7asfavxwjr5wx9qsd3k-lix-static-x86_64-unknown-linux-musl-2.94.0\"}";
    };

    let
      lib = nixpkgs.lib;
      forEachSystem =
        f:
        builtins.foldl' lib.recursiveUpdate { } (
          map f [
            "aarch64-linux"
            "aarch64-darwin"
            "x86_64-linux"
          ]
        );
    in
    forEachSystem (
      system:
      let
        pkgs = nixpkgs.legacyPackages.${system};
        devInputs = with pkgs; [
          # the full list of available packages can be searched at:
          # https://search.nixos.org/packages?channel=unstable&
          #
          # the version for each package is whatever version is in the `NixOS/nixpkgs` repository
          # at the revision specified in the `flake.lock` file.
          stdenv.cc
          gnumake
          pkg-config
          yq-go
          dotnetCorePackages.sdk_8_0
          mono
          (pnpm.override { nodejs = nodejs_24; })
          nodejs_24
          bun
          python314
          uv
          rye
          yarn
          ruby
          php83
          php83Packages.composer
          go_1_26
          (pkgs.lib.lowPrio gotools) # lowPrio to avoid conflict with ruby's bundle
          # provides some extra programs that `gotools` does not, e.g.
          # ast-to-pattern gogrep irdump staticcheck structlayout structlayout-optimize structlayout-pretty unused
          go-tools
          deno
          jdk21
          postgresql_14
          rubocop
          rubyPackages.yard
        ];

        devTools = pkgs.buildEnv {
          name = "stainless-dev-tools";
          paths = devInputs;
        };

        shellHook = ''
          # Note this is duplicated with package.json for prisma
          # "prisma": "^7.4.1" <-- nix prisma version (grep marker)
          export PRISMA_QUERY_ENGINE_LIBRARY=${pkgs.prisma-engines_7}/lib/libquery_engine.node
          export PRISMA_QUERY_ENGINE_BINARY=${pkgs.prisma-engines_7}/bin/query-engine
          export PRISMA_SCHEMA_ENGINE_BINARY=${pkgs.prisma-engines_7}/bin/schema-engine
          # required for xunit 3 to work
          export DOTNET_ROOT=${pkgs.dotnetCorePackages.sdk_8_0}/share/dotnet
        '';

        stainlessEnv = pkgs.writeShellApplication {
          name = "stainless-env";
          runtimeInputs = [ devTools ];
          text = ''
            ${shellHook}

            exec "$@"
          '';
        };
      in
      {
        packages.${system} = {
          default = stainlessEnv;
        };
      }
    );
}
