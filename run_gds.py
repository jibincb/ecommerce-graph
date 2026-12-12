import os
import certifi

os.environ.setdefault("SSL_CERT_FILE", certifi.where())
from datetime import timedelta

from dotenv import load_dotenv
from graphdatascience.session import (
    AuraAPICredentials,
    DbmsConnectionInfo,
    GdsSessions,
    SessionMemory,
)

load_dotenv()


def run_gds_pipeline() -> None:
    sessions = GdsSessions(
        api_credentials=AuraAPICredentials(
            client_id=os.environ["CLIENT_ID"],
            client_secret=os.environ["CLIENT_SECRET"],
        )
    )

    db_connection = DbmsConnectionInfo(
        uri=os.environ["NEO4J_URI"],
        username=os.environ["NEO4J_USERNAME"],
        password=os.environ["NEO4J_PASSWORD"],
    )

    gds = sessions.get_or_create(
        session_name="d2c-merchandising-batch",
        memory=SessionMemory.m_2GB,
        db_connection=db_connection,
        ttl=timedelta(minutes=30),
    )

    try:
        gds.verify_connectivity()

        # Clear stale bundle edges so re-runs stay idempotent
        gds.run_cypher("MATCH ()-[r:SIMILAR_BUNDLE]->() DELETE r")

        # 1. Node Similarity on Product -> Customer to uncover cross-order bundles
        G_sim, _ = gds.graph.project.native(
            graph_name="bipartite-purchases",
            node_label_filter=["Product", "Customer"],
            relationship_type_filter=["PURCHASED_BY"],
        )
        sim_res = gds.node_similarity.write(
            G_sim,
            write_relationship_type="SIMILAR_BUNDLE",
            write_property="score",
            similarity_cutoff=0.15,
            top_k=5,
        )
        print(f"Node Similarity wrote {sim_res.relationships_written} SIMILAR_BUNDLE edges.")
        gds.graph.drop(G_sim)

        # 2. Article Rank on Later -> Earlier edges to identify true Gateway SKUs
        G_seq, _ = gds.graph.project.native(
            graph_name="repeat-journeys",
            node_label_filter=["Product"],
            relationship_type_filter=["FOLLOWED_FROM"],
            relationship_properties=["transitions"],
        )
        ar_res = gds.article_rank.write(
            G_seq,
            write_property="gateway_score",
            relationship_weight_property="transitions",
        )
        print(f"Article Rank scored {ar_res.node_properties_written} products.")
        gds.graph.drop(G_seq)

        # 3. Louvain on the new SIMILAR_BUNDLE network to group buyer personas
        G_comm, _ = gds.graph.project.native(
            graph_name="bundle-network",
            node_label_filter=["Product"],
            relationship_type_filter=["SIMILAR_BUNDLE"],
            relationship_properties=["score"],
        )
        louvain_res = gds.louvain.write(
            G_comm,
            write_property="persona_cluster",
            relationship_weight_property="score",
        )
        print(f"Louvain detected {louvain_res.community_count} buyer-persona clusters.")
        gds.graph.drop(G_comm)
    finally:
        gds.delete()
        print("Aura GDS session deleted.")


if __name__ == "__main__":
    run_gds_pipeline()