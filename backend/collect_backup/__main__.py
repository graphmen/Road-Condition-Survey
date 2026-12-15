from backend.collect_backup.replicator import Replicator


def main() -> None:
    Replicator().run_forever()


if __name__ == "__main__":
    main()
